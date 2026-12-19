// The original audit probes are now maintained as regression tests.
import {spawnSync} from 'node:child_process';
const result=spawnSync(process.execPath,['--test','test/sync-reliability.test.js'],{stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exitCode=result.status??1;
