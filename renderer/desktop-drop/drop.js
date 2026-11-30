'use strict';
function accepts(e) {
  return Array.from(e.dataTransfer?.types || []).includes('application/x-appfolder-items');
}
for (const name of ['dragenter','dragover']) addEventListener(name, e => {
  if (!accepts(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
});
addEventListener('drop', e => {
  if (!accepts(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  window.desktopDrop.commit();
});
