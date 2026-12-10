import json, numpy as np, sys, time
from fastembed import TextEmbedding
ch=json.load(open('chunks.json')); cs=json.load(open('cases.json'))
tx={c['id']:c['text'].lower() for c in ch}
def cov(ids,kw):
    t=' '.join(tx[i] for i in ids); hit=[k for k in kw if k.lower() in t]; return len(hit)/len(kw)
def report(name,get):
    g=[c for c in cs if not c['adv']]; any1=full=0; mean=0
    for c in g:
        f=cov(get(c),c['kw']); mean+=f; any1+= f>0; full+= f==1
    print(f"{name:55s} ≥1 palabra: {any1}/{len(g)} ({100*any1//len(g)}%)  todas: {full}/{len(g)}  media: {100*mean/len(g):.0f}%")
    return dict(modelo=name,conAlguna=any1,conTodas=full,total=len(g),media=round(100*mean/len(g)))
res=[report('búsqueda léxica (la del banco, sin evidencia forzada)',lambda c:c['lex'])]
for m in sys.argv[1:]:
    t=time.time(); e=TextEmbedding(m)
    P=np.array(list(e.passage_embed([c['text'] for c in ch]))); Q=np.array(list(e.query_embed([c['q'] for c in cs])))
    P/=np.linalg.norm(P,axis=1,keepdims=True); Q/=np.linalg.norm(Q,axis=1,keepdims=True)
    top={c['id']:[ch[j]['id'] for j in np.argsort(-(Q[i]@P.T))[:5]] for i,c in enumerate(cs)}
    res.append(report(m,lambda c:top[c['id']])); print('   ',round(time.time()-t),'s')
json.dump(res,open('ret-res.json','w'),ensure_ascii=False)
