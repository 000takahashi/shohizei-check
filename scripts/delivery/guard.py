"""Offline release inventory. Reject drift; never extract archives or publish."""
from pathlib import Path
from hashlib import sha256
import json, re, stat, unicodedata, zipfile, sys

LIMIT=32*1024**2
DENY=re.compile(r'(^|/)(?:\.|__MACOSX/)|初回コード|解除コード|秘密鍵|(?:^|/)(?:credentials|password(?!-guide\.html$)|private\.key)|\.(?:env|map|log|db|sqlite3?|sql|bak|old|pem|key|p12|zip|gz|rar|7z|tar|cjs|py|command|patch|sh|exe)(?:\.|$)',re.I)
SECRET=re.compile(rb'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|password|client_secret)["\x27]?\s*[:=]\s*["\x27][^"\x27\r\n]{12,}["\x27]|sourceMappingURL\s*=',re.I)
# High-confidence patterns only. Never log a matched value.
UNQUOTED = re.compile(
    rb'\b(?:api[_-]?key|access[_-]?token|password|client_secret)\s*[:=]\s*'
    rb'[a-z0-9_+/=-]{16,}(?=[\s,;}]|$)', re.I)
TOKEN = re.compile(rb'\b(?:gh[pousr]_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9_]{60,}|sk_live_[a-zA-Z0-9]{20,})\b')
WEB={'.html','.js','.css','.txt','.png','.svg','.webp','.xml','.webmanifest'}
def pathkey(name):
    s=unicodedata.normalize('NFKC',name)
    if any(c in s for c in '\\:') or any(unicodedata.category(c) in ('Cc','Cf') for c in s) or any(not t or t in ('.','..') or t!=t.rstrip('. ') or t[0] in '=+-@' for t in s.split('/')):
        raise ValueError('unsafe name')
    return s.casefold()

def bounded(z,entry):
    with z.open(entry) as stream:
        return stream.read(min(entry.file_size,LIMIT)+1)

def scan(root,channel,exceptions=None):
    if channel not in ('web','customer','review','internal'): raise ValueError('channel')
    if exceptions is None:exceptions=[]
    if type(exceptions)!=list or not all(isinstance(e,str) for e in exceptions):raise ValueError('exception list')
    approved={pathkey(e) for e in exceptions}
    if len(approved)!=len(exceptions):raise ValueError('duplicate exception')
    files={};seen=set();total=0
    def add(name,size,reader,folder=False):
        nonlocal total
        key=pathkey(name)
        if key in seen or len(seen)>=5000: raise ValueError('collision or count')
        seen.add(key)
        if folder:return
        total+=size
        if size>LIMIT or total>8*LIMIT:raise ValueError('size')
        flags=[]
        if DENY.search(key): flags.append('restricted-name')
        if channel!='internal' and not flags:
            allowed=WEB if channel=='web' else {'.html','.txt'} if channel=='customer' else WEB|{'.pdf','.csv','.md'}
            if Path(key).suffix not in allowed and key not in approved: flags.append('unexpected-type')
        digest=''
        if channel!='internal' and not flags:
            data=reader()
            if len(data)!=size:raise ValueError('size changed')
            digest=sha256(data).hexdigest()
            if data.startswith((b'PK\x03\x04',b'\x1f\x8b',b'7z\xbc\xaf',b'Rar!')) or any(rule.search(data) for rule in (SECRET, UNQUOTED, TOKEN)): flags.append('content-review')
        files[name]=[size,digest,flags]
    if any(x.is_symlink() for x in (root,*root.parents)):raise ValueError('link')
    archive=''
    if channel=='internal' and (root.suffix.lower()!='.zip' or not root.is_file()):
        raise ValueError('internal ZIP only: 通常のZIPファイルを指定してください')
    if root.is_dir():
        def visit(p):
            for f in sorted(p.iterdir()):
                mode=f.lstat().st_mode
                if stat.S_ISDIR(mode):
                    pathkey(f.name)
                    if not any(f.iterdir()):raise ValueError('empty folder')
                    visit(f)
                elif stat.S_ISREG(mode):add(f.relative_to(root).as_posix(),f.stat().st_size,f.read_bytes)
                else:raise ValueError('special file')
        visit(root)
    elif root.is_file() and root.suffix.lower()=='.zip':
        if root.stat().st_size>LIMIT:raise ValueError('archive size')
        import io
        blob=root.read_bytes()
        archive=sha256(blob).hexdigest()
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            for i in z.infolist():
                if i.orig_filename!=i.filename or i.flag_bits&1 or stat.S_IFMT(i.external_attr>>16) not in (0,stat.S_IFREG,stat.S_IFDIR):raise ValueError('unsupported entry')
                if i.is_dir() and i.file_size:raise ValueError('directory data')
                add(i.filename.removesuffix('/'),i.file_size,lambda:bounded(z,i),i.is_dir())
    elif root.is_file() and root.suffix.lower()=='.html':
        add(root.name,root.stat().st_size,root.read_bytes)
    else:raise ValueError('missing or wrong input')
    if not files:raise ValueError('empty')
    return dict(channel=channel,archive=archive,files=files)

def verdict(old,new,requested):
    if requested!=old['channel'] or new['channel']!=requested or requested=='internal':return 'HOLD'
    if any(row[2] for row in new['files'].values()):return 'BLOCK'
    if old!=new:return 'CHANGED'
    return 'MATCH'

def main(args):
    home=Path(__file__).resolve().parent
    def load(name):
        try:
            return json.loads((home/name).read_text(encoding='utf-8'))
        except json.JSONDecodeError as err:
            raise ValueError(f'{name} JSON形式エラー {err.lineno}行 {err.colno}列') from err
        except (OSError,UnicodeError) as err:
            raise ValueError(f'{name} 読み込み失敗 {type(err).__name__}') from err
    config=load('targets.json')
    base=load('baseline.json')
    inventory=args==['--inventory']
    if not isinstance(config,dict) or not isinstance(base,dict) or not base or set(config)!=set(base):
        raise ValueError('targets.json と baseline.json の対象ID一覧を確認してください')
    if inventory:
        print('INVENTORY ONLY')
        jobs=[(k,None,None) for k in config]
    elif len(args)==3 and all(x.strip() for x in args):jobs=[args]
    else:raise ValueError('usage: guard.py --inventory または guard.py 対象ID 用途 実パス')
    failed=0
    for k,ch,alt in jobs:
        try:
            if k not in config:raise ValueError('未登録の対象ID')
            role,path,ex=config[k]
            if not isinstance(path,str) or not path.strip():raise ValueError('設定パスが空です')
            if inventory:ch=role
            if type(ex)!=list:raise ValueError('exception array required')
            root=Path(alt) if alt is not None else home/path
            print('target',repr(k),repr(str(root.resolve())))
            if root.name!=(home/path).name or role!=base[k]['channel']:raise ValueError('target mismatch')
            pathkey(root.name)
            current=scan(root,role,ex)
            result=verdict(base[k],current,ch)
            print(k,result,len(current['files']))
            if current['archive'] and current['archive']!=base[k]['archive']:print('ZIP bytes changed')
            if current['archive']:
                print('ZIP SHA256',current['archive'])
            else:
                print('MANIFEST SHA256',sha256(json.dumps(current,sort_keys=True).encode()).hexdigest())
                if root.is_file():
                    digest=current['files'][root.name][1]
                    if digest:print('FILE SHA256',digest)
            for name,(_,_,issues) in current['files'].items():
                if role!='internal' and issues:print('review',repr(name),*issues)
            if current!=base[k]:
                a,b=base[k]['files'],current['files']
                if current['archive'] and a==b and current['archive']!=base[k]['archive']:
                    print('ZIP全体に差があります。項目一覧が同じでも再確認してください。')
                for name in sorted(a.keys()|b.keys()):
                    if a.get(name)!=b.get(name):print('change',repr(name))
                print('added',len(b.keys()-a.keys()),'removed',len(a.keys()-b.keys()),'modified',sum(a[x]!=b[x] for x in a.keys()&b.keys()))
            if result!='MATCH' and not (inventory and role=='internal' and base[k]==current):
                failed=max(failed,1)
        except Exception as e:
            print('BLOCK',repr(k),type(e).__name__,repr(str(e))[:170])
            failed=2
    return int(failed)
if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except Exception as e:print('BLOCK',type(e).__name__,repr(str(e))[:180]);sys.exit(2)
