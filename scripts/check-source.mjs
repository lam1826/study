import {readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
for(const directory of ['worker','web','scripts']){
  for(const name of readdirSync(directory).sort()){
    if(/\.(mjs|js)$/.test(name))execFileSync(process.execPath,['--check',directory+'/'+name],{stdio:'inherit'});
  }
}
