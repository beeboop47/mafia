const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const fixture=fs.readFileSync(path.join(__dirname,'new-roles.test.cjs'),'utf8').split('const messages =')[0];
const game=new Function('require','__dirname',fixture+'\nreturn game;')(require,__dirname);
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');

function localVotes(c){
  const start=html.indexOf('    function resolveDay(');
  vm.runInContext(html.slice(start,html.indexOf('\n    function ',start+1)),c);
  const nodes={};c.$=id=>nodes[id] ||= {};
  c.endGame=result=>{c.winner=result;c.state.phase='gameover';};
}

function loadGameFunction(c,name){
  const start=html.indexOf(`    function ${name}(`);
  vm.runInContext(html.slice(start,html.indexOf('\n    function ',start+1)),c);
}

for(const neutral of ['framer','gambler','serial_killer','leader','persuader']){
  for(const autoSideWinChecks of [true,false]){
    for(const mode of ['offline','online']){
      test(`${mode}: two Good and ${neutral} each have a winning vote with side wins ${autoSideWinChecks}`,async()=>{
        for(const eliminated of [0,1,2]){
          const c=game(['citizen','detective',neutral]);
          c.state.phase='day';c.state.autoSideWinChecks=autoSideWinChecks;
          c.state.day.votes=Object.fromEntries(c.state.players.map(p=>[p.id,p.id===eliminated?(eliminated+1)%3:eliminated]));
          const expected=eliminated===2?'Good':c.roleOf(c.playerOf(2)).title;
          // No earlier win check: the elimination itself must capture the trio.
          if(mode==='offline'){localVotes(c);c.resolveDay();}else await c.resolveOnlineDay();
          assert.equal(c.state.phase,'gameover');
          assert.equal(c.winner.winner,expected);
          assert.equal(c.winner.personalWinners,undefined);
        }
      });
    }
  }
}

test('night kills capture the last three before reactions settle',()=>{
  const c=game(['citizen','detective','serial_killer']);
  c.state.night.pendingAttacks=[{attackerId:2,targetId:0,sourceAction:'kill'}];
  c.resolveOnlineNightBeforeReactions();
  assert.equal(c.checkWin().winner,'Serial Killer');
});

test('larger games use the latest trio, including multiple eliminations before the next win check',()=>{
  const c=game(['citizen','detective','gambler','mafia']);c.state.phase='day';
  c.setPlayerAlive(c.playerOf(3),false);
  c.setPlayerAlive(c.playerOf(0),false);
  assert.equal(c.checkWin().winner,'Gambler');
  const d=game(['citizen','detective','gambler','mafia']);d.state.phase='day';
  d.setPlayerAlive(d.playerOf(0),false);
  d.setPlayerAlive(d.playerOf(3),false);
  assert.equal(d.checkWin().winner,'Good');
});

test('revivals refresh the trio and clear it when more than three players return',()=>{
  const c=game(['citizen','detective','gambler','mafia']);c.state.phase='day';
  c.setPlayerAlive(c.playerOf(3),false);c.setPlayerAlive(c.playerOf(0),false);
  assert.equal(c.checkWin().winner,'Gambler');
  c.setPlayerAlive(c.playerOf(3),true);
  c.setPlayerAlive(c.playerOf(3),false);
  assert.equal(c.checkWin().winner,'Good');
  c.setPlayerAlive(c.playerOf(0),true);c.setPlayerAlive(c.playerOf(3),true);
  assert.equal(c.state.finalThreePlayers,null);
});

test('true allegiance changes refresh the trio; framing does not alter it',()=>{
  const c=game(['citizen','detective','gambler']);c.state.phase='day';c.checkWin();
  c.playerOf(0).roleOverrides={orientation:'evil'};
  c.setPlayerAlive(c.playerOf(0),false);
  assert.equal(c.checkWin().winner,'Good');
  const d=game(['citizen','detective','gambler']);d.state.phase='day';
  d.playerOf(0).framedRoleId='mafia';d.setPlayerAlive(d.playerOf(0),false);
  assert.equal(d.checkWin().winner,'Gambler');
});

test('host removal records the trio before the removed seat is excluded',()=>{
  const c=game(['citizen','detective','gambler']);c.state.phase='day';
  loadGameFunction(c,'removePlayerFromGame');
  assert.equal(c.removePlayerFromGame(c.playerOf(0)),true);
  assert.equal(c.checkWin().winner,'Gambler');
});

test('Jester must complete its vote-out condition even after outlasting one of two Good players',async()=>{
  const c=game(['citizen','detective','jester']);c.state.phase='day';
  c.setPlayerAlive(c.playerOf(0),false);
  assert.equal(c.checkWin().winner,'Good');
  const d=game(['citizen','detective','jester']);d.state.phase='day';
  d.state.day.votes={0:2,1:2,2:0};await d.resolveOnlineDay();
  assert.equal(d.winner.winner,'Jester');
});

test('final-three history persists across host restoration and older snapshots keep their default result',()=>{
  const c=game(['citizen','detective','gambler']);c.state.phase='day';
  c.setPlayerAlive(c.playerOf(0),false);
  c.publicGameLogs=()=>[];loadGameFunction(c,'serializeAuthoritativeState');
  const saved=JSON.parse(JSON.stringify(c.serializeAuthoritativeState()));
  const restored=game();restored.restorePresetSettings=()=>{};
  loadGameFunction(restored,'hydratePersistedState');
  assert.equal(restored.hydratePersistedState(saved),true);
  assert.equal(restored.checkWin().winner,'Gambler');
  delete saved.finalThreePlayers;
  restored.hydratePersistedState(saved);
  assert.equal(restored.checkWin().winner,'Good');
});

test('a new deal clears history from a previous match',()=>{
  const c=game(['citizen','gambler']);
  c.state.finalThreePlayers=[{id:0,orientation:'good'},{id:1,orientation:'neutral'},{id:2,orientation:'good'}];
  c.chooseRoundPreset=()=>null;c.dealRoles=()=>true;
  c.assignRoles();
  assert.equal(c.state.finalThreePlayers,null);
  assert.equal(c.checkWin().winner,'Good');
});

for(const neutral of ['framer','gambler','serial_killer','leader','persuader']){
  for(const autoSideWinChecks of [true,false]){
    for(const mode of ['offline','online']){
      test(`${mode}: each allegiance can win from Good/${neutral}/Evil with side wins ${autoSideWinChecks}`,async()=>{
        for(const [eliminated,winner] of [[2,'Good'],[0,neutral==='serial_killer'?'Serial Killer':neutral[0].toUpperCase()+neutral.slice(1)],[1,'Evil']]){
          const c=game(['detective',neutral,'mafia']);
          c.state.phase='day';c.state.autoSideWinChecks=autoSideWinChecks;
          assert.equal(c.checkWin().done,false);
          c.state.day.votes=Object.fromEntries(c.state.players.map(p=>[p.id,p.id===eliminated?(eliminated+1)%3:eliminated]));
          if(mode==='offline'){localVotes(c);c.resolveDay();}else await c.resolveOnlineDay();
          assert.equal(c.state.phase,'gameover');
          assert.equal(c.playerOf(eliminated).alive,false);
          assert.equal(c.winner.winner,winner);
          assert.equal(c.winner.personalWinners,undefined);
        }
      });
    }
  }
}

test('Neutral wins the whole game against Evil and alone, without a shared survival reward',()=>{
  for(const ids of [['framer','mafia'],['gambler'],['leader','persuader']]){
    const c=game(ids),result=c.checkWin();
    assert.equal(result.done,true);
    assert.equal(result.winner,ids.map(id=>c.state.roles.find(r=>r.id===id)).filter(r=>r.orientation==='neutral').map(r=>r.title).join(' & '));
    assert.equal(result.personalWinners,undefined);
  }
});

test('dead and removed Neutrals cannot take a final-two victory',()=>{
  for(const removed of [true,false]){
    const c=game(['detective','gambler','mafia']);
    if(removed)c.playerOf(1).removed=true;else c.playerOf(1).alive=false;
    assert.equal(c.checkWin().winner,'Evil');
  }
});

test('Neutrals keep larger no-Evil and no-Good games open until a win condition is met',()=>{
  for(const autoSideWinChecks of [true,false]){
    for(const ids of [['detective','gambler','leader'],['mafia','gambler','leader'],['gambler','leader','framer']]){
      const c=game(ids);c.state.autoSideWinChecks=autoSideWinChecks;
      assert.equal(c.checkWin().done,false);
    }
  }
});

test('ordinary side wins remain optional above two players',()=>{
  for(const [ids,winner] of [[['detective','citizen','bodyguard'],'Good'],[['mafia','mafia','gambler'],'Evil']]){
    const c=game(ids);c.state.autoSideWinChecks=true;
    assert.equal(c.checkWin().winner,winner);
    c.state.autoSideWinChecks=false;
    assert.equal(c.checkWin().done,false);
  }
});

test('Jester cannot claim a final-two survival victory, but voting Jester out still wins immediately',async()=>{
  for(const [ids,winner] of [[['jester','mafia'],'Evil'],[['jester','citizen'],'Good'],[['jester'],'Nobody'],[['jester','framer'],'Framer']]){
    const c=game(ids);assert.equal(c.checkWin().winner,winner);
  }
  const c=game(['detective','jester','mafia']);c.state.phase='day';
  c.state.day.votes={0:1,1:2,2:1};await c.resolveOnlineDay();
  assert.equal(c.winner.winner,'Jester');
});

test('Hater and Undercover retain precedence over the circular final-two matchups',async()=>{
  const c=game(['detective','gambler','hater']);c.state.phase='day';
  c.playerOf(2).haterTargetId=0;c.state.day.votes={0:2,1:0,2:0};
  await c.resolveOnlineDay();assert.equal(c.winner.winner,'Evil');
  assert.equal(game(['undercover','mafia']).checkWin().winner,'Good');
});

test('temporary fake deaths still count as players and true allegiance determines final-two results',()=>{
  const c=game(['detective','gambler','mafia']);
  c.playerOf(0).alive=false;c.playerOf(0).fakeDeathReturnRound=2;
  assert.equal(c.checkWin().done,false);
  delete c.playerOf(0).fakeDeathReturnRound;
  c.playerOf(1).framedRoleId='citizen';
  assert.equal(c.checkWin().winner,'Gambler');
  c.playerOf(1).roleOverrides={orientation:'good'};
  assert.equal(c.checkWin().winner,'Evil');
});
