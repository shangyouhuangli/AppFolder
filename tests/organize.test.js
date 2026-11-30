'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {overlaps, contains, place, snapToEdges} = require('../main/layout');
const {transfer} = require('../main/organize');
const rect = (x,y,width,height) => ({x,y,width,height});
const item = (id,path = id) => ({id,path});

test('disconnected or smaller display never forces overlapping outer bounds', () => {
  const area = rect(0,0,440,250);
  const one = place(rect(-1000,20,210,200),[area],[]);
  const two = place(rect(-1000,20,210,200),[area],[one]);
  assert.ok(contains(area,one) && contains(area,two));
  assert.equal(overlaps(one,two,8),false);
  assert.equal(place(rect(0,0,168,168),[area],[one,two]),null);
});

test('negative coordinates and nearby edge snapping', () => {
  const monitor = rect(-1600,0,1600,900), a=rect(-500,50,180,180);
  const near=rect(-309,52,180,180);
  assert.deepEqual(snapToEdges(near,[monitor],[a]),rect(-312,50,180,180));
});

test('move does not lose items already present in the destination and copy grants fresh ids', () => {
  const a=[item('x','same'),item('y')], b=[item('z','SAME')];
  const move=transfer(a,b,['x','y'],{},()=>'unused');
  assert.deepEqual(move.source,[a[0]]);
  assert.deepEqual(move.target,[b[0],a[1]]);
  const copy=transfer(a,b,['y'],{copy:true},()=>'new');
  assert.equal(copy.source,a);
  assert.deepEqual(copy.target,[b[0],{id:'new',path:'y'}]);
});

test('custom reorder preserves group order and inserts beside target', () => {
  const a=['a','b','c','d'].map(i=>item(i));
  assert.deepEqual(transfer(a,a,['d','b'],{anchor:'a'}).source.map(i=>i.id),['b','d','a','c']);
  assert.equal(transfer(a,a,['a'],{anchor:'a'}),null);
});

test('drag stops at the glass edge and can slide without a shadow-sized gap', () => {
  const {slide, alignment} = require('../main/drag-layout');
  const panel = rect(0,0,100,100), neighbor = rect(130,0,100,100);
  const near = rect(24,0,100,100);
  assert.deepEqual(slide(panel,near,[['neighbor',neighbor]]).rect,near);
  assert.equal(alignment(near,[],[neighbor]).x.delta,6);
  const hit = slide(near,rect(55,10,100,100),[['neighbor',neighbor]]);
  assert.deepEqual(hit.rect,rect(30,10,100,100));
  assert.deepEqual([...hit.hits],['neighbor']);
});
