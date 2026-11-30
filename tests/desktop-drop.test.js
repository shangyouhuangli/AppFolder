'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {createDesktopDropTarget}=require('../main/desktop-drop');

test('desktop arrow target follows only desktop and commits only its trusted top frame',async t=>{
  const frame={}; const contents={mainFrame:frame};
  let visible=false, valid=false, receive, count=0;
  class Window {
    webContents=contents;
    loadFile(){return Promise.resolve();}
    isDestroyed(){return false;}
    showInactive(){visible=true;}
    hide(){visible=false;}
    setBounds(){}
  }
  const target=createDesktopDropTarget({
    BrowserWindow:Window, ipcMain:{on(_,fn){receive=fn;}},
    screen:{getCursorScreenPoint:()=>({x:500,y:350})}, restrictWindow(){},
    isDesktop:()=>valid, finish:()=>count++
  });
  t.after(()=>target.stop());
  target.start({});
  for(let i=0;i<4;i++) await wait(18);
  assert.equal(visible,false);
  valid=true;
  for(let i=0;!visible && i<20;i++) await wait(18);
  assert.equal(visible,true);
  receive({sender:{},senderFrame:frame});
  assert.equal(count,0);
  receive({sender:contents,senderFrame:frame});
  assert.equal(visible,false);
  assert.equal(count,1);
});
