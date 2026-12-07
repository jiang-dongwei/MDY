import test from 'node:test';
import assert from 'node:assert/strict';
import {themes,appearanceChoices,changeAppearance,shellTheme,themeSamples} from './desktop/themes.mjs';

test('legacy, missing and invalid appearance fields default independently',()=>{
  assert.deepEqual(appearanceChoices(),{theme:'jade',mode:'light'});
  assert.deepEqual(appearanceChoices(null),{theme:'jade',mode:'light'});
  assert.deepEqual(appearanceChoices({theme:'coral'}),{theme:'coral',mode:'light'});
  assert.deepEqual(appearanceChoices({theme:'slate',mode:'unknown'}),{theme:'slate',mode:'light'});
  assert.deepEqual(appearanceChoices({theme:'unknown',mode:'dark'}),{theme:'jade',mode:'dark'});
  assert.equal(themes.length,16);
  for(const theme of themes)assert.deepEqual(shellTheme({theme:theme.id}),{
    id:theme.id,mode:'light',accent:theme.accent,tint:theme.tint
  });
});

test('mode and palette updates are independent and reject invalid input',()=>{
  const night=changeAppearance({theme:'rose'},'mode','dark');
  assert.deepEqual(night,{theme:'rose',mode:'dark'});
  const changed=changeAppearance(night,'theme','amber');
  assert.deepEqual(changed,{theme:'amber',mode:'dark'});
  assert.deepEqual(changeAppearance(changed,'mode','light'),{theme:'amber',mode:'light'});
  assert.throws(()=>changeAppearance(night,'theme','no'),/配色无效/);
  assert.throws(()=>changeAppearance(night,'mode',true),/显示模式无效/);
  assert.throws(()=>changeAppearance(night,'other','dark'));
});

function rgb(hex){return hex.slice(1).match(/../g).map(x=>parseInt(x,16));}
function contrast(a,b){
  const l=rgb=>rgb.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
    .reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  const [x,y]=[l(a),l(b)].sort((x,y)=>y-x);
  return (x+.05)/(y+.05);
}

test('all 16 night palettes are distinct with legible caption symbols, accents, and button text',()=>{
  assert.equal(new Set(themeSamples.map(t=>t.dark.accent)).size,16);
  assert.equal(new Set(themeSamples.map(t=>t.dark.tint)).size,16);
  for(const {id,accent,tint} of themeSamples.map(t=>t.dark)){
    assert.ok(contrast(rgb(accent),rgb(tint))>=4.5,id+' caption');
    assert.ok(contrast(rgb(accent),rgb('#20232a'))>=4.5,id+' panel accent');
    assert.ok(contrast(rgb(accent),rgb('#16181d'))>=4.5,id+' primary button');
    for(const surface of [tint,'#20232a','#292d35']){
      assert.ok(contrast(rgb('#f1f2f4'),rgb(surface))>=4.5,id+' text');
      assert.ok(contrast(rgb('#bfc4cd'),rgb(surface))>=4.5,id+' muted text');
    }
  }
});