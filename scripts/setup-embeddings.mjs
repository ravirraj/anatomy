import { setupModel } from "../lib/embeddings/setup.ts";
import { codeRankCandidate } from "../lib/embeddings/model-manifest.ts";
import { EmbeddingError } from "../lib/embeddings/provider.ts";

try {
  const result=await setupModel(codeRankCandidate,process.env.EMBEDDING_MODEL_DIR??".cache/anatomy-embeddings",AbortSignal.timeout(600000));
  console.log(JSON.stringify({model:codeRankCandidate.id,reused:result.reused}));
} catch(error) {
  console.error(error instanceof EmbeddingError ? `${error.message}. ${codeRankCandidate.blocker??"Check the configured model directory."}` : "Model setup failed; check directory permissions and connectivity.");
  process.exitCode=1;
}
