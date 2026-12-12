import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
export function encrypt(key:string, value:Buffer, context:string) {
 const iv=randomBytes(12); const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv); cipher.setAAD(Buffer.from(context));
 return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]);
}
export function decrypt(key:string,value:Buffer,context:string) {
 const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),value.subarray(0,12)); decipher.setAAD(Buffer.from(context)); decipher.setAuthTag(value.subarray(-16));
 return Buffer.concat([decipher.update(value.subarray(12,-16)),decipher.final()]);
}
export function seal(key:string,value:unknown,context:string) { return encrypt(key,Buffer.from(JSON.stringify(value)),context).toString('base64'); }
export function unseal<T>(key:string,value:string,context:string):T { return JSON.parse(decrypt(key,Buffer.from(value,'base64'),context).toString()); }
