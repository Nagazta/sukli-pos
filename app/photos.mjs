import {validateImage} from './core.mjs';

const allowed=new Set(['image/jpeg','image/png','image/webp']);
// Reduce uploaded photos before storing them in IndexedDB; never upload or fetch a photo.
export function validatePhotoFile(file){
  if(!file||!allowed.has(file.type))throw new Error('Choose a JPG, PNG or WebP photo.');
  if(!file.size||file.size>10*1024*1024)throw new Error('Choose a photo smaller than 10 MB.');
}
export async function preparePhoto(file){
  validatePhotoFile(file);
  const url=URL.createObjectURL(file),image=new Image();
  try{
    image.src=url;
    try{await image.decode();}catch{throw new Error('This photo could not be opened. Choose a different image.');}
    if(!image.naturalWidth||!image.naturalHeight)throw new Error('This photo has no usable image data.');
    const scale=Math.min(1,640/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Photo processing is not available on this device.');
    ctx.fillStyle='#fffdf8';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return validateImage(canvas.toDataURL('image/jpeg',0.8));
  }finally{URL.revokeObjectURL(url);}
}
