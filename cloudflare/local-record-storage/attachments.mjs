import {digest} from './finance.mjs';

const roles = {
  'bank-logo': 128 * 1024,
  'debt-logo': 128 * 1024,
  'upkeep-photo': 512 * 1024,
  receipt: 1024 * 1024,
  document: 2 * 1024 * 1024,
  screenshot: 512 * 1024,
  annotation: 512 * 1024
};

function ownerPrefix(identity) {
  if ([identity?.workspace,identity?.owner].some(x=>typeof x!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(x))) {
    throw new Error('Authenticated attachment owner required');
  }
  return identity.workspace+'/'+identity.owner+'/';
}
function blobKey(identity,id) {
  const prefix=ownerPrefix(identity);
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid attachment identifier');
  return prefix+id;
}
const ascii=(bytes,start,length)=>String.fromCharCode(...bytes.subarray(start,start+length));
function signature(bytes) {
  if(bytes.length>=24&&ascii(bytes,1,3)==='PNG'&&bytes[0]===137&&ascii(bytes,12,4)==='IHDR'&&
    bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10)return 'image/png';
  if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)return 'image/jpeg';
  if(bytes.length>=16&&ascii(bytes,0,4)==='RIFF'&&ascii(bytes,8,4)==='WEBP')return 'image/webp';
  if(bytes.length>=12&&ascii(bytes,0,5)==='%PDF-')return 'application/pdf';
  return '';
}

// R2-shaped local service. Its identity must come from the authenticated
// caller. Signature checks are a first gate, not a decoder or malware scan.
export function attachmentStorage(bucket) {
  return {
    async upload(identity,{id,purpose,bytes,type,at=Date.now()}){
      const key=blobKey(identity,id);
      if(!Object.hasOwn(roles,purpose)||!(bytes instanceof Uint8Array)||bytes.byteLength>roles[purpose]||
        !type||signature(bytes)!==type||type==='application/pdf'&&!['receipt','document'].includes(purpose)){
        throw Error('Attachment format or size is unsupported');
      }
      const hash=await digest(bytes);
      const existing=await bucket.head(key);
      if(existing){
        if(existing.customMetadata.hash!==hash||existing.customMetadata.purpose!==purpose)throw Error('Attachment identifier is already used');
        return {id,type,bytes:bytes.byteLength};
      }
      const result=await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},
        customMetadata:{purpose,hash,created:String(at)},onlyIf:{etagDoesNotMatch:'*'}});
      if(!result){
        const concurrent=await bucket.head(key);
        if(concurrent?.customMetadata.hash!==hash||concurrent.customMetadata.purpose!==purpose)throw Error('Attachment insertion conflict');
      }
      return {id,type,bytes:bytes.byteLength};
    },
    async hasImage(identity,id,purpose){
      const object=await bucket.head(blobKey(identity,id));
      return object?.customMetadata?.purpose===purpose&&/^image\/(?:jpeg|png|webp)$/.test(object.httpMetadata?.contentType);
    },
    read:(identity,id)=>bucket.get(blobKey(identity,id)),
    async remove(identity,id,isReferenced){
      const key=blobKey(identity,id);
      if(await isReferenced(identity,id))throw Error('Attachment is in use');
      await bucket.delete(key);
    },
    async findOrphans(identity,before,isReferenced){
      const prefix=ownerPrefix(identity);
      const page=await bucket.list({prefix,limit:100,include:['customMetadata']});
      const orphans=[];
      for(const object of page.objects){
        const id=object.key.slice(prefix.length);
        if(Number(object.customMetadata.created)<before&&!await isReferenced(identity,id))orphans.push(id);
      }
      // Report candidates only. A live system needs a tombstone/outbox
      // coordinated with record references before deleting any object.
      return {orphans,cursor:page.cursor};
    }
  };
}
