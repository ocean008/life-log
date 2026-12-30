import os, sys, socket, json, hashlib, sqlite3, time, re, fcntl
from pathlib import Path
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',TOKENIZERS_PARALLELISM='false',OPENBLAS_NUM_THREADS='1',OMP_NUM_THREADS='2')
os.umask(0o077)
def offline(event,args):
    if event=='socket.__new__' and args[1]!=socket.AF_UNIX:
        raise PermissionError()
sys.addaudithook(offline)
import numpy as np
import torch
from PIL import Image
from transformers import AutoTokenizer, AutoModel, CLIPModel, CLIPProcessor
torch.set_num_threads(2)
version=hashlib.sha256(Path(__file__).with_name('revisions.json').read_bytes()+b'v1').hexdigest()
sha=lambda doc:hashlib.sha256(doc.encode()).hexdigest()

class Models:
    def __init__(self,root):
        self.token=AutoTokenizer.from_pretrained(root/'text',local_files_only=True)
        self.model=AutoModel.from_pretrained(root/'text',local_files_only=True).eval()
        self.clip=CLIPModel.from_pretrained(root/'image',local_files_only=True).eval()
        self.process=CLIPProcessor.from_pretrained(root/'image',local_files_only=True)
    @torch.inference_mode()
    def encode(self,items,kind):
        if kind=='text':
            inputs=self.token(items,padding=True,truncation=True,max_length=256,return_tensors='pt')
            out=self.model(**inputs).last_hidden_state
            vector=(out*inputs.attention_mask.unsqueeze(-1)).sum(1)
        elif kind=='photo':
            vector=self.clip.get_image_features(**self.process(images=items,return_tensors='pt'))
        else:
            vector=self.clip.get_text_features(**self.process(text=['a photo of '+q for q in items],padding=True,truncation=True,max_length=77,return_tensors='pt'))
        return torch.nn.functional.normalize(vector).numpy()

class Index:
    def __init__(self,home,models):
        self.home,self.models=home,models
        self.db=sqlite3.connect(home/'search.sqlite')
        self.db.execute('CREATE TABLE IF NOT EXISTS vectors(id, fingerprint, model, kind, part, vector, PRIMARY KEY(id,fingerprint,model,kind,part))')
        self.db.execute('DELETE FROM vectors WHERE model<>?',(version,))
        self.db.commit()
        self.ready=False
        self.retry={}
        self.queue=[]
    def scan(self):
        self.source=sqlite3.connect((self.home/'life.sqlite').as_uri()+'?mode=ro',uri=True)
        current={i:sha(doc) for i,doc in self.source.execute("SELECT id,doc FROM entries WHERE json_extract(doc,'$.deletedAt') IS NULL")}
        saved=dict(self.db.execute("SELECT id,fingerprint FROM vectors WHERE kind='done'"))
        with self.db:
            for i,f in self.db.execute('SELECT DISTINCT id,fingerprint FROM vectors').fetchall():
                if current.get(i)!=f:self.db.execute('DELETE FROM vectors WHERE id=?',(i,))
        self.queue=[(i,f) for i,f in current.items() if saved.get(i)!=f]
        self.ready=not self.queue
    def read(self,i):
        row=self.source.execute('SELECT doc FROM entries WHERE id=?',(i,)).fetchone()
        return row and row[0]
    def step(self):
        i,f=self.queue.pop()
        doc=self.read(i)
        if not doc or sha(doc)!=f:return
        e=json.loads(doc)
        text=' '.join(str(e[k]) for k in ('text','meal','category','direction','currency','amount','kg','kcal') if e.get(k)!=None)
        tokens=self.models.token(text,add_special_tokens=False,return_offsets_mapping=True,verbose=False)['offset_mapping']
        parts=[(tokens[n][0],text[tokens[n][0]:tokens[min(n+223,len(tokens)-1)][1]]) for n in range(0,len(tokens),192)]
        def save(kind,part,v):
            self.db.execute('INSERT OR REPLACE INTO vectors VALUES(?,?,?,?,?,?)',(i,f,version,kind,part,v))
        start=self.db.execute("SELECT count(*) FROM vectors WHERE id=? AND kind='text'",(i,)).fetchone()[0]
        batch=parts[start:start+8]
        if batch:
            vec=self.models.encode([p for _,p in batch],'text')
            if self.read(i)!=doc:return
            with self.db:
                for (offset,_),v in zip(batch,vec):save('text',offset,v.tobytes())
            if start+len(batch)<len(parts):
                self.queue.insert(0,(i,f))
                return
        photo=e.get('photo')
        if photo:
            if not re.fullmatch(r'[\w-]+\.(?:jpe?g|png|webp|gif|heic)',photo,re.I):return
            with Image.open(self.home/'photos'/photo) as im:
                image=self.models.encode([im.convert('RGB')],'photo')[0]
        if self.read(i)==doc:
            with self.db:
                if photo:save('photo',0,image.tobytes())
                save('done',0,None)
    def query(self,q):
        hits=[]
        for kind,encoder,threshold in [('text','text',.39),('photo','query',.245)]:
            v=self.models.encode([q],encoder)[0]
            rows=self.db.execute('SELECT id,fingerprint,part,vector FROM vectors WHERE kind=?',(kind,))
            while True:
                batch=rows.fetchmany(1024)
                if not batch:break
                scores=np.frombuffer(b''.join(r[3] for r in batch),dtype=np.float32).reshape(len(batch),-1)@v
                hits.extend([*batch[j][:3],kind,float(scores[j])] for j in np.flatnonzero(scores>=threshold))
        return dict(ready=self.ready,hits=sorted(hits,key=lambda h:-h[-1]))

def serve(home,root):
    lock=open(home/'search.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    sock=socket.socket(socket.AF_UNIX)
    path=home/'search.sock'
    path.unlink(missing_ok=True)
    sock.bind(str(path))
    sock.listen(8)
    idx=Index(home,Models(root))
    scan=0
    while (home/'search.enabled').exists():
        if not idx.queue and time.monotonic()>=scan:
            try:idx.scan()
            except Exception:idx.ready=False
            scan=time.monotonic()+5
        sock.settimeout(.001 if idx.queue else .5)
        try:
            conn,_=sock.accept()
            with conn:
                conn.settimeout(2)
                q=json.loads(conn.makefile('rb').readline(4096))
                if isinstance(q,str) and len(q)<=256:
                    conn.sendall(json.dumps(idx.query(q)).encode())
        except Exception:pass
        if idx.queue:
            try:idx.step()
            except Exception:idx.ready=False

if __name__=='__main__':
    serve(*map(Path,sys.argv[1:]))
