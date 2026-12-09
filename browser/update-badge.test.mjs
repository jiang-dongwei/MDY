import test from 'node:test';
import assert from 'node:assert/strict';
import {taskbarUpdateBadge} from './desktop/update-badge.mjs';

test('Windows overlay reflects detected updates before download, and clears when unavailable',()=>{
 const calls=[],icon={isEmpty:()=>false},set=taskbarUpdateBadge({setOverlayIcon:(...args)=>calls.push(args)},icon);
 set(undefined,true);set(undefined,true);set('0.9.34',false);set('0.9.34',true);set('0.9.34',true);set(undefined,true);
 assert.deepEqual(calls,[[null,''],[icon,'MDY 有可用更新'],[null,'']]);
});

test('taskbar icon can be reapplied after Windows creates or restores its button',()=>{
 const calls=[],icon={isEmpty:()=>false},set=taskbarUpdateBadge({setOverlayIcon:value=>calls.push(value)},icon);
 set(true,true);set(true,true);set(true,true,true);set(false,true);set(false,true,true);
 assert.deepEqual(calls,[icon,icon,null,null]);
});
