from __future__ import annotations

import re
import threading
import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from app.schemas import RadixCacheStats, RadixNodeSummary, RadixTreeResponse

_TOKEN_RE = re.compile(r"\S+\s*|\s+")


def _split_prefix_tokens(text: str) -> List[str]:
    if not text:
        return []
    return _TOKEN_RE.findall(text)


def _new_kv_id(prefix: str = "kv") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


@dataclass
class _RadixNode:
    node_id: str
    kv_cache_id: str
    tokens: List[str] = field(default_factory=list)
    parent_id: Optional[str] = None
    children_ids: List[str] = field(default_factory=list)
    branch_id: str = "main"
    label: str = ""
    model: str = "llama3.2:1b"
    hit_count: int = 0
    is_pruned: bool = False


@dataclass
class RadixMatchResult:
    node_id: str
    kv_cache_id: str
    prefix_tokens_reused: int
    new_tokens: int
    total_tokens: int
    cache_hit: bool


class RadixKVCache:
    """
    In-memory RadixAttention-inspired prefix tree for KV-cache sharing across
    forked prompt/completion branches.

    Shared prompt prefixes live on common ancestor nodes so forked branches
    reuse existing `kv_cache_id` prefixes instead of re-evaluating earlier tokens.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._nodes: Dict[str, _RadixNode] = {}
        self._root_id = "radix_root"
        self._reused_tokens = 0
        self._cache_hits = 0
        self._cache_misses = 0
        self._pruned_branches = 0
        self._reset_locked()

    def _reset_locked(self) -> None:
        self._nodes = {
            self._root_id: _RadixNode(
                node_id=self._root_id,
                kv_cache_id="kv_root",
                tokens=[],
                parent_id=None,
                children_ids=[],
                branch_id="main",
                label="Root Prefix",
                model="shared",
            )
        }
        self._reused_tokens = 0
        self._cache_hits = 0
        self._cache_misses = 0
        self._pruned_branches = 0

    @staticmethod
    def _common_prefix_len(a: List[str], b: List[str]) -> int:
        limit = min(len(a), len(b))
        idx = 0
        while idx < limit and a[idx] == b[idx]:
            idx += 1
        return idx

    def _collect_subtree_ids_locked(self, node_id: str) -> List[str]:
        result: List[str] = []
        stack = [node_id]
        while stack:
            curr = stack.pop()
            node = self._nodes.get(curr)
            if node is None:
                continue
            result.append(curr)
            stack.extend(node.children_ids)
        return result

    def insert_or_match(
        self,
        text: str,
        branch_id: str = "main",
        model: str = "llama3.2:1b",
        label: Optional[str] = None,
        parent_kv_cache_id: Optional[str] = None,
    ) -> RadixMatchResult:
        """
        Insert a tokenized prompt/output path into the radix tree, splitting
        existing nodes on partial prefix matches and reusing shared ancestors.
        """
        tokens = _split_prefix_tokens(text)
        with self._lock:
            start_node = self._nodes[self._root_id]
            if parent_kv_cache_id:
                for candidate in self._nodes.values():
                    if candidate.kv_cache_id == parent_kv_cache_id:
                        start_node = candidate
                        break

            if not tokens:
                return RadixMatchResult(
                    node_id=start_node.node_id,
                    kv_cache_id=start_node.kv_cache_id,
                    prefix_tokens_reused=0,
                    new_tokens=0,
                    total_tokens=0,
                    cache_hit=False,
                )

            curr = start_node
            cursor = 0
            reused = 0

            while cursor < len(tokens):
                remaining = tokens[cursor:]
                best_child: Optional[_RadixNode] = None
                best_lcp = 0

                for cid in curr.children_ids:
                    child = self._nodes.get(cid)
                    if child is None or not child.tokens:
                        continue
                    lcp = self._common_prefix_len(remaining, child.tokens)
                    if lcp > best_lcp:
                        best_lcp = lcp
                        best_child = child

                if best_child is None:
                    # Completely new branch suffix under `curr`
                    new_id = f"rn_{uuid.uuid4().hex[:8]}"
                    new_node = _RadixNode(
                        node_id=new_id,
                        kv_cache_id=_new_kv_id("kv"),
                        tokens=remaining,
                        parent_id=curr.node_id,
                        children_ids=[],
                        branch_id=branch_id,
                        label=label or f"{branch_id} (+{len(remaining)}t)",
                        model=model,
                        hit_count=1,
                    )
                    self._nodes[new_id] = new_node
                    curr.children_ids.append(new_id)
                    curr = new_node
                    cursor = len(tokens)
                    break

                if best_lcp < len(best_child.tokens):
                    # Split `best_child` into shared prefix + diverging old suffix
                    shared_tokens = best_child.tokens[:best_lcp]
                    old_suffix = best_child.tokens[best_lcp:]

                    split_id = f"rn_{uuid.uuid4().hex[:8]}"
                    split_node = _RadixNode(
                        node_id=split_id,
                        kv_cache_id=_new_kv_id("kv"),
                        tokens=shared_tokens,
                        parent_id=curr.node_id,
                        children_ids=[best_child.node_id],
                        branch_id=best_child.branch_id,
                        label=f"Shared Prefix ({len(shared_tokens)}t)",
                        model=best_child.model,
                        hit_count=best_child.hit_count + 1,
                    )
                    self._nodes[split_id] = split_node

                    # Re-parent original child under split node
                    curr.children_ids = [
                        split_id if cid == best_child.node_id else cid for cid in curr.children_ids
                    ]
                    best_child.tokens = old_suffix
                    best_child.parent_id = split_id

                    reused += best_lcp
                    cursor += best_lcp
                    curr = split_node

                    if cursor < len(tokens):
                        new_suffix = tokens[cursor:]
                        new_id = f"rn_{uuid.uuid4().hex[:8]}"
                        new_node = _RadixNode(
                            node_id=new_id,
                            kv_cache_id=_new_kv_id("kv"),
                            tokens=new_suffix,
                            parent_id=split_id,
                            children_ids=[],
                            branch_id=branch_id,
                            label=label or f"{branch_id} (+{len(new_suffix)}t)",
                            model=model,
                            hit_count=1,
                        )
                        self._nodes[new_id] = new_node
                        split_node.children_ids.append(new_id)
                        curr = new_node
                        cursor = len(tokens)
                    break

                # Full match on `best_child` — traverse deeper
                best_child.hit_count += 1
                reused += len(best_child.tokens)
                cursor += len(best_child.tokens)
                curr = best_child

            total = len(tokens)
            new_tokens = max(0, total - reused)
            cache_hit = reused > 0

            self._reused_tokens += reused
            if cache_hit:
                self._cache_hits += 1
            else:
                self._cache_misses += 1

            return RadixMatchResult(
                node_id=curr.node_id,
                kv_cache_id=curr.kv_cache_id,
                prefix_tokens_reused=reused,
                new_tokens=new_tokens,
                total_tokens=total,
                cache_hit=cache_hit,
            )

    def fork(
        self,
        parent_id: str,
        label: str,
        branch_id: str = "fork",
        model: str = "llama3.2:1b",
    ) -> Optional[RadixNodeSummary]:
        with self._lock:
            parent = self._nodes.get(parent_id)
            if parent is None:
                return None

            new_id = f"rn_{uuid.uuid4().hex[:8]}"
            child = _RadixNode(
                node_id=new_id,
                kv_cache_id=_new_kv_id("kv"),
                tokens=[],
                parent_id=parent_id,
                children_ids=[],
                branch_id=branch_id,
                label=label.strip() or f"Fork ({branch_id})",
                model=model,
                hit_count=1,
            )
            self._nodes[new_id] = child
            parent.children_ids.append(new_id)
            depth = self._node_depth_locked(new_id)
            return self._to_summary(child, depth=depth)

    def prune(self, node_id: str) -> Tuple[bool, int]:
        """Remove a branch subtree from the KV-cache radix tree (protects root)."""
        with self._lock:
            if node_id == self._root_id or node_id not in self._nodes:
                return False, 0

            node = self._nodes[node_id]
            if node.parent_id and node.parent_id in self._nodes:
                parent = self._nodes[node.parent_id]
                parent.children_ids = [cid for cid in parent.children_ids if cid != node_id]

            removed_ids = self._collect_subtree_ids_locked(node_id)
            for rid in removed_ids:
                self._nodes.pop(rid, None)
            self._pruned_branches += 1
            return True, len(removed_ids)

    def clear(self) -> None:
        with self._lock:
            self._reset_locked()

    def _node_depth_locked(self, node_id: str) -> int:
        depth = 0
        curr = self._nodes.get(node_id)
        seen = set()
        while curr is not None and curr.parent_id is not None and curr.parent_id not in seen:
            seen.add(curr.parent_id)
            depth += 1
            curr = self._nodes.get(curr.parent_id)
        return depth

    @staticmethod
    def _to_summary(node: _RadixNode, depth: int) -> RadixNodeSummary:
        raw_preview = "".join(node.tokens).strip()
        preview = (raw_preview[:96] + "...") if len(raw_preview) > 96 else raw_preview
        return RadixNodeSummary(
            node_id=node.node_id,
            kv_cache_id=node.kv_cache_id,
            parent_id=node.parent_id,
            children_ids=list(node.children_ids),
            branch_id=node.branch_id,
            label=node.label,
            model=node.model,
            token_count=len(node.tokens),
            preview=preview,
            hit_count=node.hit_count,
            depth=depth,
            is_pruned=node.is_pruned,
        )

    def get_tree(self) -> RadixTreeResponse:
        with self._lock:
            ordered: List[RadixNodeSummary] = []
            stack: List[Tuple[str, int]] = [(self._root_id, 0)]
            while stack:
                nid, depth = stack.pop()
                node = self._nodes.get(nid)
                if node is None:
                    continue
                ordered.append(self._to_summary(node, depth=depth))
                for cid in reversed(node.children_ids):
                    stack.append((cid, depth + 1))

            total_lookups = self._cache_hits + self._cache_misses
            hit_rate = round(self._cache_hits / total_lookups, 4) if total_lookups > 0 else 0.0
            total_cached_tokens = sum(len(n.tokens) for n in self._nodes.values())
            stats = RadixCacheStats(
                total_nodes=len(self._nodes),
                total_cached_tokens=total_cached_tokens,
                reused_tokens=self._reused_tokens,
                cache_hits=self._cache_hits,
                cache_misses=self._cache_misses,
                hit_rate=hit_rate,
                pruned_branches=self._pruned_branches,
            )
            return RadixTreeResponse(stats=stats, nodes=ordered)
