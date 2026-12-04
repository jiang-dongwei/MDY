import assert from 'node:assert/strict';
import {test} from 'node:test';
import {shellStatePublisher} from './desktop/shell-state.mjs';

function renderer(){
  return {states:[],destroyed:false,isDestroyed(){return this.destroyed;},send(channel,state){
    assert.equal(channel,'desk:state');
    this.states.push(structuredClone(state));
  }};
}

test('each shell renderer receives initial and changed state but not identical snapshots',()=>{
  const publisher=shellStatePublisher(), rail=renderer(), panel=renderer();
  const state={active:1,tabs:[{id:1,title:'Plan',url:'https://example.test/',back:false,forward:false}],
    theme:{id:'default'},openPanel:null,ready:undefined};
  publisher.send(state,[rail,undefined]);
  publisher.send(structuredClone(state),[rail,panel]);
  const changes=[{tabs:[{...state.tabs[0],url:'https://example.test/#tasks',back:true}]},
    {openPanel:'updates'},{checking:true},{checking:false,ready:'0.9.12'},{theme:{id:'blue'}},{active:2}];
  for(const change of changes){
    Object.assign(state,change);
    publisher.send(state,[rail,panel]);
    publisher.send(structuredClone(state),[rail,panel]);
  }
  assert.equal(rail.states.length,1+changes.length);
  assert.deepEqual(panel.states,rail.states);
  assert.deepEqual(rail.states.at(-1),state);
});

test('shell document reset resends only to that renderer; destroyed recipients are skipped',()=>{
  const publisher=shellStatePublisher(), rail=renderer(), panel=renderer(), recipients=[rail,panel];
  publisher.send({active:1},recipients);
  publisher.reset(panel);
  publisher.send({active:1},recipients);
  assert.equal(rail.states.length,1);
  assert.equal(panel.states.length,2);
  panel.destroyed=true;
  publisher.send({active:2},recipients);
  assert.equal(rail.states.length,2);
  assert.equal(panel.states.length,2);
});

test('repeated navigation failures are still emitted to the rail; normal state resumes',()=>{
  const publisher=shellStatePublisher(), rail=renderer(), panel=renderer();
  const state={active:1}, failure={...state,error:'Page load failed'};
  publisher.send(state,[rail,panel]);
  publisher.send(failure,[rail],{force:true});
  publisher.send(failure,[rail],{force:true});
  publisher.send(state,[rail,panel]);
  assert.deepEqual(rail.states,[state,failure,failure,state]);
  assert.deepEqual(panel.states,[state]);
});

test('synthetic navigation bursts keep observable state changes and drop repeat deliveries',()=>{
  const publisher=shellStatePublisher(), rail=renderer(), panel=renderer();
  const tabs=Array.from({length:10},(_,i)=>({id:i+1,title:`Tab ${i+1}`,url:`https://example.test/tab/${i+1}`,back:false,forward:false}));
  const expected=[];
  let baselineSends=0;
  for(let i=0;i<100;i++){
    const url=`https://example.test/workspace#tasks-${i}`;
    const navigation={active:1,openPanel:null,tabs:[{...tabs[0],url,back:i>0},...tabs.slice(1)]};
    const title={...navigation,tabs:[{...navigation.tabs[0],title:`Tasks ${i}`},...tabs.slice(1)]};
    expected.push(navigation,title);
    // Navigate, title update, finish loading, then focus; the last two carry the same state here.
    for(const state of [navigation,title,title,title]){
      baselineSends+=2;
      publisher.send(structuredClone(state),[rail,panel]);
    }
  }
  assert.equal(baselineSends,800);
  assert.equal(rail.states.length+panel.states.length,400);
  assert.deepEqual(rail.states,expected);
  assert.deepEqual(panel.states,expected);
});