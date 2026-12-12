import {createHash} from 'node:crypto';
import type {Prisma,LedgerType} from './generated/prisma/client.js';
import {AppError} from './errors.js';
import {displayPkr} from '@safar/shared';
import {notifyWallet,notifyRechargeUsage} from './wallet-notifications.js';
export function fingerprint(value:unknown){return createHash('sha256').update(JSON.stringify(value,(_key,v)=>typeof v==='bigint'?v.toString():v)).digest('hex');}
export function commissionPaise(farePaise:bigint,rateBps:number){if(farePaise<0n||!Number.isInteger(rateBps)||rateBps<0||rateBps>10000)throw new Error('Invalid commission inputs.');return (farePaise*BigInt(rateBps)+5000n)/10000n;}
export async function lockWallets(tx:Prisma.TransactionClient,ids:string[]){for(const id of [...new Set(ids)].sort())await tx.$queryRaw`SELECT id FROM wallets WHERE id=${id}::uuid FOR UPDATE`;}
export async function postJournal(tx:Prisma.TransactionClient,input:{key:string;hash:string;reference:string;rideId?:string;fundingEvent?:boolean;entries:{walletId:string;type:LedgerType;delta:bigint}[]}){
 if(input.entries.length<2||input.entries.some(e=>e.delta===0n)||input.entries.reduce((n,e)=>n+e.delta,0n)!==0n)throw new Error('A balanced journal is required.');
 await lockWallets(tx,input.entries.map(e=>e.walletId));
 const previous=await tx.ledgerJournal.findUnique({where:{idempotencyKey:input.key}});
 if(previous){if(previous.requestHash!==input.hash)throw new AppError(409,'IDEMPOTENCY_CONFLICT','This operation key was already used for different values.');return previous;}
 const journal=await tx.ledgerJournal.create({data:{idempotencyKey:input.key,requestHash:input.hash,reference:input.reference}});
 for(const entry of input.entries){
  const wallet=await tx.wallet.update({where:{id:entry.walletId},data:{balancePaise:{increment:entry.delta},version:{increment:1}}});
  await tx.walletTransaction.create({data:{walletId:entry.walletId,journalId:journal.id,type:entry.type,direction:entry.delta>0n?'CREDIT':'DEBIT',amountPaise:entry.delta>0n?entry.delta:-entry.delta,balanceAfterPaise:wallet.balancePaise,reference:input.reference,rideId:input.rideId}});
  if(input.fundingEvent!==false&&wallet.userId&&entry.delta>0n&&(entry.type==='TOPUP'||entry.type==='ADJUSTMENT')){
   await tx.wallet.update({where:{id:wallet.id},data:{rechargeCycle:{increment:1},rechargeBasePaise:wallet.balancePaise>0n?wallet.balancePaise:0n,rechargeUsedPaise:0n}});
   await notifyWallet(tx,{walletId:wallet.id,eventKey:`credit:${journal.id}:${wallet.id}`,kind:'WALLET_CREDIT',title:'Wallet recharged',message:`${displayPkr(entry.delta.toString())} has been added to your wallet. Balance: ${displayPkr(wallet.balancePaise.toString())}.`});
  }
  if(wallet.userId&&entry.type==='COMMISSION'&&entry.delta<0n){
   const used=wallet.rechargeUsedPaise-entry.delta;
   await tx.wallet.update({where:{id:wallet.id},data:{rechargeUsedPaise:used}});
   await notifyRechargeUsage(tx,{...wallet,rechargeUsedPaise:used});
  }
 }
 return journal;
}
