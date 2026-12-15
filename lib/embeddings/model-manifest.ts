import type { EmbeddingIdentity } from "./provider.ts";

export type ModelManifest = { version:1; id:string; status:"blocked"|"reviewed"; blocker?:string; upstream:string;
  repository:string; revision:string; license:string; attribution:string; identity:EmbeddingIdentity;
  compatibility:{runtime:string; platforms:readonly string[]; verified:boolean};
  distribution?:{kind:"local-build";published:false;procedure:string};
  evidence?:{referenceSource:string;opset:number;maxTokens:number;maxAbsoluteError:number;meanAbsoluteError:number;minimumCosine:number;normalization:string};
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

/** Official weights, reviewed source, reproducible local FP32 export. The ONNX
 * package is NOT hosted at the upstream URL; setup requires an explicit bundle. */
export const codeRankFp32:ModelManifest = {
  version:1,id:"coderankembed-fp32",status:"reviewed",repository:"nomic-ai/CodeRankEmbed",
  revision:"3c4b60807d71f79b43f3c4363786d9493691f8b1",
  upstream:"https://huggingface.co/nomic-ai/CodeRankEmbed/tree/3c4b60807d71f79b43f3c4363786d9493691f8b1",
  license:"MIT",attribution:"Nomic AI and CoRNStack authors; reviewed model implementation includes Tri Dao copyright. See tools/embeddings/NOTICE.md.",
  identity:{model:"nomic-ai/CodeRankEmbed",revision:"3c4b60807d71f79b43f3c4363786d9493691f8b1",dimensions:768,
    tokenizer:"BertTokenizer/91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854/config7809f768/js0.2.0",
    preprocessing:"coderank-query-colon-space/raw-document-1",pooling:"last-hidden-state-cls",normalization:"none",
    artifact:"83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d"},
  compatibility:{runtime:"onnxruntime-node@1.23.2;tokenizers@0.2.0;opset17;CPU;1..1024 tokens",platforms:["win32-x64","linux-x64-glibc"],verified:true},
  distribution:{kind:"local-build",published:false,procedure:"tools/embeddings/reference_export.py; docs/EMBEDDINGS_LOCAL.md"},
  evidence:{referenceSource:"502ccfb9c2d5dac976109ac2f04dc3125d8540329e5d4af92bc587d6dc65edcd",opset:17,maxTokens:1024,
    maxAbsoluteError:0.000010728836059570312,meanAbsoluteError:0.0000011119208162805687,minimumCosine:0.9999998807907104,normalization:"none"},
  files:[
    {path:"model.onnx",bytes:547879437,sha256:"83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d"},
    {path:"config.json",bytes:1525,sha256:"5ff856a41d0f53ef2d74520627d464bd75c2efd8f26f381bd528654895c29b6c"},
    {path:"tokenizer.json",bytes:711649,sha256:"91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854"},
    {path:"tokenizer_config.json",bytes:1417,sha256:"7809f768ee3614618b3f1b91dcbfab4f6a9d4b79fb1ad5d17feb65a7c1bb5b7a"},
    {path:"MODEL_CARD.md",bytes:3096,sha256:"69a6d76a2b533dd0f293b5d1b33a5b433201af38cf48c887b8ec795b641849a0"},
    {path:"NOTICE.md",bytes:2219,sha256:"58b0296e6420b97dd7cad24c32627179cc59bb971d7fe5fbabc80c2066ba4c42"},
  ],
};
