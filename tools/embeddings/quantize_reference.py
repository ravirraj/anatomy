"""Optional offline experiment, never replaces the accepted FP32 bundle."""
import argparse, hashlib, json, shutil, time
from pathlib import Path
import onnx
import onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType

p=argparse.ArgumentParser()
p.add_argument('--source',required=True)
p.add_argument('--output',required=True)
p.add_argument('--manifest',help='Accepted FP32 artifact-manifest.json; writes an experiment-only runtime manifest')
a=p.parse_args()
assert ort.__version__=='1.23.2' and onnx.__version__=='1.17.0'
source=Path(a.source); output=Path(a.output); output.mkdir(parents=True,exist_ok=False)
def sha(file):
    with open(file,'rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()
assert sha(source/'model.onnx')=='83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d'
start=time.perf_counter()
# Dynamic activation quantization suits transformers without a calibration
# corpus. Only constant-weight MatMul is eligible; attention products stay FP32.
# Reduced range avoids AVX2 U8S8 saturation on portability targets.
quantize_dynamic(str(source/'model.onnx'),str(output/'model.onnx'),op_types_to_quantize=['MatMul'],weight_type=QuantType.QInt8,per_channel=True,reduce_range=True,extra_options={'MatMulConstBOnly':True})
for name in ['config.json','tokenizer.json','tokenizer_config.json','MODEL_CARD.md','NOTICE.md']:
    shutil.copyfile(source/name,output/name)
graph=onnx.load(str(output/'model.onnx'))
summary={'experimental':True,'accepted':False,'tool':'onnxruntime/1.23.2','policy':'dynamic-matmul-qint8-perchannel-reducedrange-1','sourceSha256':sha(source/'model.onnx'),'sha256':sha(output/'model.onnx'),'seconds':time.perf_counter()-start,'files':[{'path':f.name,'bytes':f.stat().st_size,'sha256':sha(f)} for f in sorted(output.iterdir())],'operators':{k:sum(n.op_type==k for n in graph.graph.node) for k in sorted(set(n.op_type for n in graph.graph.node))}}
(output/'quantization.json').write_text(json.dumps(summary,indent=2)+'\n',encoding='utf8')
print(json.dumps(summary))
if a.manifest:
    manifest=json.loads(Path(a.manifest).read_text(encoding='utf8'))
    assert manifest['identity']['artifact']==summary['sourceSha256']
    for item in manifest['files']:
        assert sha(source/item['path'])==item['sha256']
    manifest['id']='coderankembed-int8-experiment'
    manifest['blocker']='Experiment only; not accepted or selectable through application configuration'
    manifest['identity']['model']+='-dynamic-int8-experiment'
    manifest['identity']['artifact']=summary['sha256']
    manifest.pop('evidence',None)
    manifest['compatibility']={'runtime':'Experimental CPU ONNX Runtime 1.23.2; parity/portability acceptance separate','platforms':[], 'verified':True}
    # This permits explicit offline execution of byte-reviewed artifacts only.
    # It is not added to knownManifests/configuration and makes no acceptance claim.
    manifest['distribution']={'kind':'local-build','published':False,'procedure':'tools/embeddings/quantize_reference.py'}
    manifest['files']=summary['files']
    (output/'experimental-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf8')
