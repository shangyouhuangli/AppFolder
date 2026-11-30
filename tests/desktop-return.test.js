'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {putOnDesktop}=require('../main/desktop-return');

test('return uses the original desktop file without modifying it', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'af-return-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const old=path.join(root,'Original.txt');
  fs.writeFileSync(old,'original');
  assert.equal(putOnDesktop({sourcePath:old,path:'missing',name:'Original'},root,()=>false),old);
  assert.equal(fs.readFileSync(old,'utf8'),'original');
});

test('return copies cached shortcuts or creates a link for other files, without overwriting', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'af-return-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const desktop=path.join(root,'Desktop');
  fs.mkdirSync(desktop);
  const old=path.join(desktop,'Tool.lnk'), cached=path.join(root,'cached.lnk'), target=path.join(root,'main.exe');
  fs.writeFileSync(old,'old'); fs.writeFileSync(cached,'cached'); fs.writeFileSync(target,'exe');
  const result=putOnDesktop({path:cached,name:'Tool'},desktop,()=>false);
  assert.equal(path.basename(result),'Tool (2).lnk');
  assert.equal(fs.readFileSync(result,'utf8'),'cached');
  const link=putOnDesktop({path:target,name:'Tool'},desktop,(dest,opts)=>{
    assert.equal(opts.target,target); fs.writeFileSync(dest,'generated'); return true;
  });
  assert.equal(path.basename(link),'Tool (3).lnk');
  assert.equal(fs.readFileSync(old,'utf8'),'old');
  assert.equal(fs.readFileSync(target,'utf8'),'exe');
});
