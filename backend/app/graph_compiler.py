from __future__ import annotations

import math
from collections import defaultdict, deque
from typing import Dict, List, Optional, Set, Tuple

from app.schemas import (
    BranchCompilation,
    CanvasEdge,
    CanvasNode,
    CompileResponse,
    NodeCompilationDetail,
    NodeType,
)


def estimate_token_count(text: str) -> int:
    """
    Lightweight, deterministic token estimator.
    Standard rule-of-thumb: ~1 token per 3.8 to 4 characters in English,
    with word boundary adjustments.
    """
    if not text:
        return 0
    words = text.strip().split()
    # Average ~1.3 tokens per word + punctuation heuristics
    token_est = int(math.ceil(len(words) * 1.3))
    char_est = int(math.ceil(len(text) / 3.8))
    return max(1, max(token_est, char_est))


class DAGCompiler:
    """
    Topological Sort & Context Assembler for Loom / ContextGraph.
    Orders context chunks, rules, and prompts into a coherent linear prompt
    while adhering to token budgeting constraints.
    """

    def __init__(
        self,
        nodes: List[CanvasNode],
        edges: List[CanvasEdge],
        max_context_limit: int = 8192,
        target_id: Optional[str] = None,
    ):
        self.nodes = nodes
        self.edges = edges
        self.max_context_limit = max_context_limit
        self.target_id = target_id
        self.node_map: Dict[str, CanvasNode] = {n.id: n for n in nodes}

    def _get_ancestor_ids(self, target_id: str) -> Set[str]:
        """Collect target_id and all upstream ancestor node IDs via reverse edges."""
        if target_id not in self.node_map:
            return set()
        rev_adj: Dict[str, List[str]] = defaultdict(list)
        for edge in self.edges:
            if edge.source in self.node_map and edge.target in self.node_map:
                rev_adj[edge.target].append(edge.source)

        visited: Set[str] = {target_id}
        queue = deque([target_id])
        while queue:
            curr = queue.popleft()
            for parent_id in rev_adj[curr]:
                if parent_id not in visited:
                    visited.add(parent_id)
                    if self.node_map[parent_id].type not in (
                        NodeType.LLM_RUNNER,
                        "llm_runner",
                        NodeType.DIFF_FORK,
                        "diff_fork",
                    ):
                        queue.append(parent_id)
        return visited

    def _build_adjacency_and_in_degree(self) -> Tuple[Dict[str, List[str]], Dict[str, int]]:
        adj: Dict[str, List[str]] = defaultdict(list)
        in_degree: Dict[str, int] = {n.id: 0 for n in self.nodes}

        for edge in self.edges:
            if edge.source in self.node_map and edge.target in self.node_map:
                adj[edge.source].append(edge.target)
                in_degree[edge.target] += 1

        return adj, in_degree

    def topological_sort(self) -> List[str]:
        """
        Kahn's Algorithm for topological sorting of canvas DAG.
        Handles cycles gracefully by falling back to remaining nodes.
        """
        adj, in_degree = self._build_adjacency_and_in_degree()
        initial_roots = sorted(
            (node_id for node_id, deg in in_degree.items() if deg == 0),
            key=lambda nid: (self.node_map[nid].position.y, self.node_map[nid].position.x, nid),
        )
        queue = deque(initial_roots)
        sorted_ids: List[str] = []

        while queue:
            curr = queue.popleft()
            sorted_ids.append(curr)

            ready_neighbors: List[str] = []
            for neighbor in adj[curr]:
                in_degree[neighbor] -= 1
                if in_degree[neighbor] == 0:
                    ready_neighbors.append(neighbor)
            for neighbor in sorted(
                ready_neighbors,
                key=lambda nid: (self.node_map[nid].position.y, self.node_map[nid].position.x, nid),
            ):
                queue.append(neighbor)

        # If cyclic or disconnected, append any remaining nodes to prevent dropouts
        for node_id in self.node_map:
            if node_id not in sorted_ids:
                sorted_ids.append(node_id)

        return sorted_ids

    def _compile_sorted(
        self,
        sorted_ids: List[str],
        allowed_ids: Optional[Set[str]] = None,
    ) -> Tuple[str, int, float, List[NodeCompilationDetail], List[NodeCompilationDetail], Optional[str]]:
        system_sections: List[str] = []
        context_sections: List[str] = []
        memory_sections: List[str] = []
        prompt_sections: List[str] = []
        default_titles: Dict[str, str] = {
            NodeType.SYSTEM: "Persona",
            NodeType.CONTEXT_CHUNK: "Reference",
            NodeType.MEMORY_STATE: "Fact",
            NodeType.PROMPT_QUERY: "prompt_query",
        }

        included_details: List[NodeCompilationDetail] = []
        muted_details: List[NodeCompilationDetail] = []
        target_llm_id: Optional[str] = None

        for nid in sorted_ids:
            if allowed_ids is not None and nid not in allowed_ids:
                continue

            node = self.node_map[nid]
            data = node.data
            ntype = node.type
            is_muted = bool(data.get("muted", False))
            raw_content = data.get("content", "")
            content = "" if raw_content is None else str(raw_content)
            raw_title = data.get("title")
            default_title = default_titles.get(ntype, "Reference")
            title = raw_title if isinstance(raw_title, str) and raw_title else default_title

            if ntype in (NodeType.LLM_RUNNER, "llm_runner"):
                if target_llm_id is None:
                    target_llm_id = node.id
                continue

            if ntype in (NodeType.DIFF_FORK, "diff_fork"):
                continue

            # Auto-calculate token count if missing, invalid, or non-positive
            raw_tok = data.get("token_count", 0)
            try:
                token_count = int(raw_tok) if raw_tok is not None and not isinstance(raw_tok, bool) else 0
            except (TypeError, ValueError):
                token_count = 0
            if token_count <= 0 and content:
                token_count = estimate_token_count(content)
            token_count = max(0, token_count)

            detail = NodeCompilationDetail(
                id=node.id,
                type=ntype,
                title=title,
                token_count=token_count,
                muted=is_muted,
                status="muted" if is_muted else "included",
            )

            if is_muted:
                muted_details.append(detail)
                continue

            included_details.append(detail)

            if ntype in (NodeType.SYSTEM, "system"):
                system_sections.append(f"[SYSTEM DIRECTIVE: {title}]\n{content}")
            elif ntype in (NodeType.MEMORY_STATE, "memory_state"):
                memory_sections.append(f"[MEMORY STATE: {title}]\n{content}")
            elif ntype in (NodeType.PROMPT_QUERY, "prompt_query"):
                prompt_sections.append(content)
            else:
                context_sections.append(f"[CONTEXT CHUNK: {title}]\n{content}")

        # Assemble prompt sections following cognitive architecture standards:
        # 1. System / Behavioral Constraints (Pinned)
        # 2. Retrieved Context / RAG Chunks (Weighted & topological)
        # 3. Conversation / State Checkpoints
        # 4. Active User Instruction
        sections: List[str] = []

        if system_sections:
            sections.append("\n\n".join(system_sections))

        if context_sections:
            ctx_text = "\n\n".join(context_sections)
            sections.append(f"--- REFERENCE CONTEXT ---\n{ctx_text}\n-------------------------")

        if memory_sections:
            mem_text = "\n\n".join(memory_sections)
            sections.append(f"--- MEMORY STATE ---\n{mem_text}\n--------------------")

        if prompt_sections:
            prompt_text = "\n\n".join(prompt_sections)
            sections.append(f"USER QUERY:\n{prompt_text}")

        assembled_prompt = "\n\n".join(sections).strip()
        total_tokens = sum(d.token_count for d in included_details)
        usage_pct = round((total_tokens / max(1, self.max_context_limit)) * 100, 2)
        return assembled_prompt, total_tokens, usage_pct, included_details, muted_details, target_llm_id

    def compile(self) -> CompileResponse:
        sorted_ids = self.topological_sort()
        allowed_ids = self._get_ancestor_ids(self.target_id) if self.target_id else None

        (
            assembled_prompt,
            total_tokens,
            usage_pct,
            included_details,
            muted_details,
            target_llm_id,
        ) = self._compile_sorted(sorted_ids, allowed_ids=allowed_ids)

        branch_compilations: Dict[str, BranchCompilation] = {}
        for nid in sorted_ids:
            node = self.node_map[nid]
            if node.type in (NodeType.LLM_RUNNER, "llm_runner"):
                ancestors = self._get_ancestor_ids(node.id)
                b_prompt, b_tokens, b_pct, b_inc, b_muted, _ = self._compile_sorted(
                    sorted_ids, allowed_ids=ancestors
                )
                target_title = str(
                    node.data.get("title")
                    or node.data.get("label")
                    or node.data.get("model")
                    or node.id
                )
                branch_compilations[node.id] = BranchCompilation(
                    target_id=node.id,
                    target_title=target_title,
                    assembled_prompt=b_prompt,
                    total_context_tokens=b_tokens,
                    budget_usage_percent=b_pct,
                    nodes_included=b_inc,
                    nodes_muted=b_muted,
                )

        return CompileResponse(
            assembled_prompt=assembled_prompt,
            total_context_tokens=total_tokens,
            max_context_limit=self.max_context_limit,
            budget_usage_percent=usage_pct,
            nodes_included=included_details,
            nodes_muted=muted_details,
            execution_target_id=target_llm_id,
            branch_compilations=branch_compilations,
        )
