import { setupModel } from "../lib/embeddings/setup.ts";
import { codeRankFp32 } from "../lib/embeddings/model-manifest.ts";
import { EmbeddingError } from "../lib/embeddings/provider.ts";

try {
  const args=process.argv.slice(2),source=args[0]==="--from"&&args.length===2?args[1]:undefined;
  if(args.length&&!source)throw new EmbeddingError("configuration");
  const result=await setupModel(codeRankFp32,process.env.EMBEDDING_MODEL_DIR??".cache/anatomy-embeddings",AbortSignal.timeout(600000),fetch,source);
  console.log(JSON.stringify({model:codeRankFp32.id,reused:result.reused}));
} catch(error) {
  console.error(error instanceof EmbeddingError ? `${error.message}. The verified FP32 export is not published. Use --from <verified-export-directory>; see docs/EMBEDDINGS_LOCAL.md.` : "Model setup failed; check directory permissions and integrity.");
  process.exitCode=1;
}
