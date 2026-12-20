from app.graph_compiler import DAGCompiler, estimate_token_count
from app.schemas import CanvasEdge, CanvasNode, Position


def test_estimate_token_count():
    assert estimate_token_count("") == 0
    assert estimate_token_count("Hello world") >= 2
    long_text = "Entities must report incidents within 6 hours of discovery."
    count = estimate_token_count(long_text)
    assert count >= 10


def test_dag_compiler_assembly_and_mute():
    nodes = [
        CanvasNode(
            id="sys1",
            type="system",
            position=Position(x=0, y=0),
            data={"title": "Sys", "content": "Be concise.", "token_count": 5},
        ),
        CanvasNode(
            id="ctx1",
            type="context_chunk",
            position=Position(x=0, y=100),
            data={"title": "Doc1", "content": "Fact A.", "token_count": 10, "muted": False},
        ),
        CanvasNode(
            id="ctx2_muted",
            type="context_chunk",
            position=Position(x=0, y=200),
            data={"title": "Doc2", "content": "Poisoned Fact B.", "token_count": 25, "muted": True},
        ),
        CanvasNode(
            id="prompt1",
            type="prompt_query",
            position=Position(x=0, y=300),
            data={"title": "Prompt", "content": "What is Fact A?", "token_count": 8},
        ),
        CanvasNode(
            id="llm1",
            type="llm_runner",
            position=Position(x=300, y=150),
            data={"model": "llama3.2:1b", "max_context_limit": 4096},
        ),
    ]

    edges = [
        CanvasEdge(id="e1", source="sys1", target="llm1"),
        CanvasEdge(id="e2", source="ctx1", target="llm1"),
        CanvasEdge(id="e3", source="ctx2_muted", target="llm1"),
        CanvasEdge(id="e4", source="prompt1", target="llm1"),
    ]

    compiler = DAGCompiler(nodes=nodes, edges=edges, max_context_limit=4096)
    result = compiler.compile()

    assert result.total_context_tokens == 5 + 10 + 8
    assert "Doc1" in result.assembled_prompt
    assert "Poisoned Fact B" not in result.assembled_prompt
    assert len(result.nodes_included) == 3
    assert len(result.nodes_muted) == 1
    assert result.nodes_muted[0].id == "ctx2_muted"
    assert result.execution_target_id == "llm1"


def test_dag_compiler_excludes_diff_fork_and_computes_branch_subgraphs():
    nodes = [
        CanvasNode(
            id="sys1",
            type="system",
            position=Position(x=0, y=0),
            data={"title": "Sys", "content": "Be concise.", "token_count": 5},
        ),
        CanvasNode(
            id="mem1",
            type="memory_state",
            position=Position(x=0, y=80),
            data={"title": "Audit Fact", "content": "FY2026 rules active.", "token_count": 6},
        ),
        CanvasNode(
            id="ctx_a",
            type="context_chunk",
            position=Position(x=0, y=160),
            data={"title": "Branch A Doc", "content": "Report within 6 hours.", "token_count": 10},
        ),
        CanvasNode(
            id="ctx_b",
            type="context_chunk",
            position=Position(x=0, y=240),
            data={"title": "Branch B Doc", "content": "Report within 24 hours.", "token_count": 12},
        ),
        CanvasNode(
            id="llm_a",
            type="llm_runner",
            position=Position(x=300, y=100),
            data={"title": "Runner A", "model": "llama3.2:1b"},
        ),
        CanvasNode(
            id="llm_b",
            type="llm_runner",
            position=Position(x=300, y=260),
            data={"title": "Runner B", "model": "llama3.2:3b"},
        ),
        CanvasNode(
            id="diff1",
            type="diff_fork",
            position=Position(x=600, y=180),
            data={
                "title": "A/B Diff",
                "branch_a_output": "6 hours",
                "branch_b_output": "24 hours",
            },
        ),
    ]

    edges = [
        CanvasEdge(id="e1", source="sys1", target="llm_a"),
        CanvasEdge(id="e2", source="mem1", target="llm_a"),
        CanvasEdge(id="e3", source="ctx_a", target="llm_a"),
        CanvasEdge(id="e4", source="sys1", target="llm_b"),
        CanvasEdge(id="e5", source="ctx_b", target="llm_b"),
        CanvasEdge(id="e6", source="llm_a", target="diff1", targetHandle="branch_a"),
        CanvasEdge(id="e7", source="llm_b", target="diff1", targetHandle="branch_b"),
    ]

    compiler = DAGCompiler(nodes=nodes, edges=edges, max_context_limit=4096)
    result = compiler.compile()

    assert "A/B Diff" not in result.assembled_prompt
    assert "MEMORY STATE" in result.assembled_prompt
    assert "llm_a" in result.branch_compilations
    assert "llm_b" in result.branch_compilations

    branch_a = result.branch_compilations["llm_a"]
    branch_b = result.branch_compilations["llm_b"]
    assert branch_a.total_context_tokens == 5 + 6 + 10
    assert "Branch A Doc" in branch_a.assembled_prompt
    assert "Branch B Doc" not in branch_a.assembled_prompt

    assert branch_b.total_context_tokens == 5 + 12
    assert "Branch B Doc" in branch_b.assembled_prompt
    assert "Branch A Doc" not in branch_b.assembled_prompt

    # Targeted compilation
    targeted = DAGCompiler(nodes=nodes, edges=edges, max_context_limit=4096, target_id="llm_b").compile()
    assert targeted.total_context_tokens == 5 + 12
    assert "Audit Fact" not in targeted.assembled_prompt
