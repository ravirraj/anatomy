import type { EmbeddingIdentity } from "./provider.ts";

export type ModelManifest = { version:1; id:string; status:"blocked"|"reviewed"; blocker?:string; upstream:string;
  repository:string; revision:string; license:string; attribution:string; identity:EmbeddingIdentity;
  compatibility:{runtime:string; platforms:readonly string[]; verified:boolean};
  files:readonly {path:string; bytes:number; sha256:string}[] };

/** Hashes identify artifacts, not export correctness. Metadata files were
 * fetched at this revision; large-file hashes/sizes come from HF LFS metadata.
 * No model weights have been executed or numerically verified. */
export const codeRankCandidate:ModelManifest = {
  version:1,id:"coderankembed-int8",status:"blocked",
  blocker:"Community mean pooling disagrees with upstream CLS pooling; ONNX attention-mask/export/tokenizer and FP32/INT8 retrieval parity are unverified. Activation requires a reviewed reproducible conversion.",
  upstream:"https://huggingface.co/nomic-ai/CodeRankEmbed/tree/3c4b60807d71f79b43f3c4363786d9493691f8b1",
  repository:"MisterTK/CodeRankEmbed-onnx-int8",revision:"517b14edd1db9c75b2c63b54d857d5055d675580",license:"MIT",
  attribution:"CodeRankEmbed by Nomic AI / CoRNStack authors; community ONNX export by sirasagi62, INT8 packaging by MisterTK. Retain upstream license before activation.",
  identity:{model:"nomic-ai/CodeRankEmbed",revision:"3c4b60807d71f79b43f3c4363786d9493691f8b1",dimensions:768,
    tokenizer:"BertTokenizer/91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854",
    preprocessing:"coderank-query-instruction/raw-document-1",pooling:"unverified-community-mean/upstream-cls",normalization:"none",
    artifact:"517b14edd1db9c75b2c63b54d857d5055d675580"},
  compatibility:{runtime:"onnxruntime-node (not installed; unverified)",platforms:[],verified:false},
  files:[
    {path:"model_int8.onnx",bytes:1241761,sha256:"504cef723203a618f5287a58348401ab133a2bb99c2f1d05e5d8c15b7673df53"},
    {path:"model_int8.onnx.data",bytes:273693696,sha256:"598d6b7f93b725aab834086c929daa050cd524c57759b00f251c2c41fc664786"},
    {path:"config.json",bytes:1608,sha256:"a9b88282146ecdefe7a2341a8918861b30bbdc80e86794bb6474f5c59100332d"},
    {path:"tokenizer.json",bytes:711649,sha256:"91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854"},
    {path:"tokenizer_config.json",bytes:1447,sha256:"8de9ab7560d7fb63338c00736faac7bb9d85d49da44c774c607e7766b59614ea"},
  ],
};
