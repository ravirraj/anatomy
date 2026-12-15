"""Development only: reviewed official CPU reference, FP32 export and parity.
No AutoModel/trust_remote_code, pickle loading or network access is used.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import time
import types

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

SOURCE_HASHES = {
    "modeling_hf_nomic_bert.py": "502ccfb9c2d5dac976109ac2f04dc3125d8540329e5d4af92bc587d6dc65edcd",
    "configuration_hf_nomic_bert.py": "8632792e922e62ab1a6feaab15baf406e223c0547a21de23ab4f520b2b36d674",
    "config.json": "5ff856a41d0f53ef2d74520627d464bd75c2efd8f26f381bd528654895c29b6c",
    "model.safetensors": "827529bcd58aef0d9082e66eeff7e7d53a02f62bd005f841a26b3d3e2fb17ebe",
    "tokenizer.json": "91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854",
    "tokenizer_config.json": "7809f768ee3614618b3f1b91dcbfab4f6a9d4b79fb1ad5d17feb65a7c1bb5b7a",
}
PREFIX = "Represent this query for searching relevant code: "
LIMIT = 1024

def sha(file):
    h = hashlib.sha256()
    with open(file, "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--reference-inputs")
    parser.add_argument("--skip-export", action="store_true")
    args = parser.parse_args()
    source, output = Path(args.source).resolve(), Path(args.output).resolve()
    for name, expected in SOURCE_HASHES.items():
        if sha(source / name) != expected:
            raise RuntimeError("Reviewed source/artifact hash mismatch: " + name)
    import numpy as np
    import torch
    from safetensors.torch import load_file
    from transformers import BertTokenizerFast
    import onnx
    import onnxruntime as ort
    import transformers
    import tokenizers
    if sys.version_info[:3] != (3, 11, 14) or torch.__version__ != "2.6.0+cpu" or transformers.__version__ != "4.45.2" or tokenizers.__version__ != "0.20.3" or onnx.__version__ != "1.17.0" or ort.__version__ != "1.23.2":
        raise RuntimeError("Use the pinned Python/reference export environment")
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    # Only the two hash-reviewed source files enter this namespace. Do not add
    # the download directory/parent to sys.path or execute a remote __init__.py.
    namespace = "_anatomy_reviewed_coderank"
    package = types.ModuleType(namespace)
    package.__path__ = [str(source)]
    sys.modules[namespace] = package
    def reviewed_module(name):
        spec = importlib.util.spec_from_file_location(namespace + "." + name, source / (name + ".py"))
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        return module
    config_type = reviewed_module("configuration_hf_nomic_bert").NomicBertConfig
    implementation = reviewed_module("modeling_hf_nomic_bert")
    config = config_type(**json.loads((source / "config.json").read_text()))
    model = implementation.NomicBertModel(config, add_pooling_layer=False)
    model.load_state_dict(load_file(str(source / "model.safetensors")), strict=True)
    model.eval()
    tokenizer = BertTokenizerFast.from_pretrained(str(source), local_files_only=True)
    output.mkdir(parents=True, exist_ok=True)

    def tokens(texts, kind="document", padding=True):
        prepared = [PREFIX + t if kind == "query" else t for t in texts]
        batch = tokenizer(prepared, padding=padding, truncation=False, return_tensors="pt")
        if batch["input_ids"].shape[1] > LIMIT:
            raise ValueError("Configured token limit exceeded; no truncation")
        return batch

    class CLS(torch.nn.Module):
        def __init__(self, original):
            super().__init__()
            self.original = original
        def forward(self, input_ids, attention_mask, token_type_ids):
            return self.original(input_ids, attention_mask=attention_mask,
                                 token_type_ids=token_type_ids).last_hidden_state[:, 0, :]

    wrapper = CLS(model).eval()
    graph = output / "model.onnx"
    if not args.skip_export:
        # Populate the upstream rotary cache to the supported cap. The export
        # slices this fixed cache by dynamic length; >1,024 is rejected by host.
        with torch.inference_mode():
            wrapper(torch.ones((1, LIMIT), dtype=torch.long),
                    torch.ones((1, LIMIT), dtype=torch.long),
                    torch.zeros((1, LIMIT), dtype=torch.long))
        dummy = tokens(["function add(a, b) { return a + b; }", "return 1"])
        torch.onnx.export(wrapper, tuple(dummy[k] for k in ["input_ids", "attention_mask", "token_type_ids"]),
                          str(graph), input_names=["input_ids", "attention_mask", "token_type_ids"],
                          output_names=["embeddings"], opset_version=17, dynamo=False,
                          dynamic_axes={k: {0: "batch", 1: "sequence"} for k in dummy} | {"embeddings": {0: "batch"}},
                          do_constant_folding=True)
        for name in ["config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "vocab.txt"]:
            shutil.copyfile(source / name, output / name)
    shutil.copyfile(source / "README.md", output / "MODEL_CARD.md")
    # Distribution hashes must survive Windows checkout CRLF conversion.
    notice = (Path(__file__).parent / "NOTICE.md").read_text(encoding="utf8")
    (output / "NOTICE.md").write_text(notice, encoding="utf8", newline="\n")
    onnx.checker.check_model(str(graph))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(graph), sess_options=options, providers=["CPUExecutionProvider"])
    cases = [
        ("query", ["Find the function that validates a source content hash"]),
        ("document", ["function add(a, b) { return a + b; }"]),
        ("document", ["def café(値):\n    return 値 + 1\n", "package main\nfunc Start() {}", "fn main() { println!(\"hello\"); }"]),
        ("document", ["// data flow\n" + "const value = compute(input);\n" * 60]),
        ("document", ["return 1;", "class Long {\n" + "method() { return this.value; }\n" * 45 + "}"]),
        ("document", ["value " * 1022]),
        # Low-level parity only; provider rejects empty/whitespace requests.
        ("document", [""]),
    ]
    records, max_error, sum_error, total_values, min_cosine = [], 0., 0., 0, 1.
    with torch.inference_mode():
        for kind, texts in cases:
            batch = tokens(texts, kind)
            expected = wrapper(**batch).numpy()
            actual = session.run(["embeddings"], {k: v.numpy() for k, v in batch.items()})[0]
            diff = np.abs(expected - actual)
            cosine = np.sum(expected * actual, axis=1) / (np.linalg.norm(expected, axis=1) * np.linalg.norm(actual, axis=1))
            max_error = max(max_error, float(diff.max()))
            sum_error += float(diff.sum()); total_values += diff.size
            min_cosine = min(min_cosine, float(cosine.min()))
            assert actual.shape == (len(texts), 768) and np.isfinite(actual).all()
            assert float(diff.max()) <= .002 and float(diff.mean()) <= .0002 and float(cosine.min()) >= .99999
            for text, vector in zip(texts, expected):
                single = tokens([text], kind)
                invariant = wrapper(**single).numpy()[0]
                assert float(np.abs(invariant - vector).max()) <= .002
            records.append({"kind": kind, "inputs": texts,
                            "tokens": {k: v.tolist() for k, v in batch.items()}, "reference": expected.tolist()})
    report = {"passed": True, "opset": 17, "maxTokens": LIMIT, "dimensions": 768,
              "cases": len(cases), "maxAbsoluteError": max_error,
              "meanAbsoluteError": sum_error / total_values, "minimumCosine": min_cosine,
              "normalization": "none", "pooling": "CLS-last-hidden-state", "graphSha256": sha(graph),
              "graphBytes": graph.stat().st_size, "versions": {"torch": torch.__version__, "onnx": onnx.__version__, "onnxruntime": ort.__version__}}
    (output / "reference-parity.json").write_text(json.dumps({"summary": report, "records": records}), encoding="utf8")
    if args.reference_inputs:
        data = json.loads(Path(args.reference_inputs).read_text(encoding="utf8"))
        vectors = []
        with torch.inference_mode():
            for start in range(0, len(data), 4):
                group = data[start:start + 4]
                # Corpus documents and question queries are grouped separately.
                if len({item["kind"] for item in group}) == 1:
                    vectors.extend(wrapper(**tokens([item["text"] for item in group], group[0]["kind"])).numpy().tolist())
                else:
                    for item in group:
                        vectors.append(wrapper(**tokens([item["text"]], item["kind"])).numpy()[0].tolist())
                if start % 400 == 0:
                    print(json.dumps({"referenceInputsCompleted":start + len(group),"total":len(data)}),flush=True)
        Path(args.reference_inputs + ".reference.json").write_text(json.dumps(vectors))
    print(json.dumps(report), flush=True)

if __name__ == "__main__":
    main()
