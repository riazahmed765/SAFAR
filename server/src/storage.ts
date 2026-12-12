import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import type { Config } from './config.js';
export interface ObjectStorage { put(key:string,bytes:Buffer):Promise<void>; get(key:string):Promise<Buffer>; }
export class LocalObjectStorage implements ObjectStorage {
 constructor(private root:string) {}
 private path(key:string) { if(!/^documents\/[a-f0-9-]+\/[a-f0-9-]+$/.test(key)) throw new Error('Invalid storage key'); return resolve(this.root,key); }
 async put(key:string,bytes:Buffer) { const path=this.path(key);await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes,{flag:'wx',mode:0o600}); }
 async get(key:string) { return readFile(this.path(key)); }
}
export class S3ObjectStorage implements ObjectStorage {
 private client:S3Client;
 constructor(private config:Config) { this.client=new S3Client({region:config.S3_REGION,endpoint:config.S3_ENDPOINT||undefined,forcePathStyle:config.S3_FORCE_PATH_STYLE,credentials:{accessKeyId:config.S3_ACCESS_KEY!,secretAccessKey:config.S3_SECRET_KEY!}}); }
 async put(key:string,bytes:Buffer) { await this.client.send(new PutObjectCommand({Bucket:this.config.S3_BUCKET,Key:key,Body:bytes,ContentType:'application/octet-stream',IfNoneMatch:'*'})); }
 async get(key:string) { const data=await this.client.send(new GetObjectCommand({Bucket:this.config.S3_BUCKET,Key:key}));return Buffer.from(await data.Body!.transformToByteArray()); }
}
export function createStorage(config:Config):ObjectStorage { return config.STORAGE_DRIVER==='s3'?new S3ObjectStorage(config):new LocalObjectStorage(config.DEMO_MODE&&config.NODE_ENV==='production'?'/tmp/safar-private-documents':resolve('.local/private-documents')); }
