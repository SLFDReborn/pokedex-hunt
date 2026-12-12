import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {extname, join, normalize} from 'node:path';

const root=process.cwd(),port=Number(process.env.PORT||4173);
const types={'.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
createServer((request,response)=>{
  const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
  const relative=pathname==='/'?'index.html':pathname.replace(/^\/+/,''),file=normalize(join(root,relative));
  if(!file.startsWith(root)){response.writeHead(403).end('Forbidden');return}
  try{
    if(!statSync(file).isFile())throw Error('Not a file');
    response.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream','cache-control':'no-store'});
    createReadStream(file).pipe(response);
  }catch{response.writeHead(404,{'content-type':'text/plain; charset=utf-8'}).end('Not found')}
}).listen(port,'127.0.0.1',()=>console.log(`Pokédex Hunt: http://127.0.0.1:${port}`));
