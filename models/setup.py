import json, sys, hashlib, os, subprocess
from pathlib import Path
root=Path(sys.argv[1])
path=Path(__file__).with_name('revisions.json')
lock=json.loads(path.read_text())
for name,model in lock.items():
    repo=model['repo']
    dest=root/name
    dest.mkdir(parents=True,exist_ok=True)
    for file,digest in lock[name]['files'].items():
        target=dest/file
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest()==digest: continue
        url='https://huggingface.co/'+repo+'/resolve/'+lock[name]['revision']+'/'+file
        subprocess.run(['curl','-fsSL','--retry','4',url,'-o',str(target)+'.part'],check=True)
        actual=hashlib.sha256(Path(str(target)+'.part').read_bytes()).hexdigest()
        if digest!=actual:
            raise ValueError(f'Checksum mismatch for {name}/{file}')
        os.replace(str(target)+'.part',target)
