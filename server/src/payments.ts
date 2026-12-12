import {createHmac,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {AppError} from './errors.js';
export interface PaymentProvider {
 createTopUp(input:{id:string;amountPaise:string}):Promise<{reference:string;status:'PENDING'}>;
 verifyWebhook(body:Buffer,signature:string):boolean;
 createPayout(input:{id:string;amountPaise:string}):Promise<{reference:string;status:'PENDING'|'SUCCEEDED'}>;
 getStatus(reference:string):Promise<'PENDING'|'SUCCEEDED'>;
}
export const mockWebhookSchema=z.object({topUpId:z.uuid(),reference:z.string().regex(/^MOCK:[a-f0-9-]{36}$/),amountPaise:z.string().regex(/^[1-9]\d*$/),status:z.literal('SUCCEEDED')}).strict();
export class MockAdapter implements PaymentProvider {
 private statuses=new Map<string,'PENDING'|'SUCCEEDED'>();
 constructor(private secret:string){}
 async createTopUp(input:{id:string;amountPaise:string}){const reference=`MOCK:${input.id}`;this.statuses.set(reference,'PENDING');return {reference,status:'PENDING' as const};}
 sign(body:Buffer){return createHmac('sha256',this.secret).update(body).digest('hex');}
 verifyWebhook(body:Buffer,signature:string){if(!/^[a-f0-9]{64}$/.test(signature))return false;return timingSafeEqual(Buffer.from(this.sign(body),'hex'),Buffer.from(signature,'hex'));}
 async createPayout(input:{id:string;amountPaise:string}){const reference=`MOCK:PAYOUT:${input.id}`;this.statuses.set(reference,'SUCCEEDED');return {reference,status:'SUCCEEDED' as const};}
 async getStatus(reference:string){return this.statuses.get(reference)??'PENDING';}
}
export class BankTransferAdapter implements PaymentProvider {
 async createTopUp(input:{id:string;amountPaise:string}){return {reference:`BANK_TRANSFER:${input.id}`,status:'PENDING' as const};}
 verifyWebhook(_body:Buffer,_signature:string){return false;}
 async createPayout(input:{id:string;amountPaise:string}){return {reference:`BANK_TRANSFER:${input.id}`,status:'PENDING' as const};}
 async getStatus(_reference:string){return 'PENDING' as const;}
}
// Provider credentials/contracts must be configured before live API calls exist.
// These adapters fail closed; the UI never presents them as working payment methods.
class UnconfiguredAdapter implements PaymentProvider {
 async createTopUp(_input:{id:string;amountPaise:string}):Promise<never>{throw new AppError(503,'PROVIDER_UNAVAILABLE','This payment provider is not configured.');}
 verifyWebhook(_body:Buffer,_signature:string){return false;}
 async createPayout(_input:{id:string;amountPaise:string}):Promise<never>{throw new AppError(503,'PROVIDER_UNAVAILABLE','This payout provider is not configured.');}
 async getStatus(_reference:string):Promise<never>{throw new AppError(503,'PROVIDER_UNAVAILABLE','This payment provider is not configured.');}
}
export class EasypaisaAdapter extends UnconfiguredAdapter{}
export class JazzCashAdapter extends UnconfiguredAdapter{}
