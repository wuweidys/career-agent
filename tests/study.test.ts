import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCounter} from '../research/metrics.mjs';
test('研究统计仅计白名单，刷新去重，错误和成功分开，不输出会话或输入',()=>{
 const c=createCounter();
 for(const s of ['privateA','privateA','privateB'])c.record(s,'GET','/',200);
 c.record('privateA','POST','/interview/answer',400);
 c.record('privateB','POST','/interview/answer',303);
 c.record('privateA','GET','/?name=private',200);
 c.record('privateA','POST','/private',303);
 assert.deepEqual(c.report(),{home:{events:3,sessions:2},answer_processed_http_400:{events:1,sessions:1},answer_processed:{events:1,sessions:1}});
});
