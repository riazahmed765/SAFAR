// Display identity comes from this account, never the last role picked on a device.
// This controls presentation only; the API still enforces roles and verification.
export function accountIdentity(input:{profileName?:string|null;accountName?:string|null;applicationName?:string|null;metadata?:Record<string,unknown>;roles?:string[];hasDriverApplication:boolean}){
 const metadata=input.metadata||{};
 const role=input.roles?.includes('DRIVER')||input.hasDriverApplication||metadata.safar_role==='driver'?'driver':'passenger';
 const name=[input.profileName,input.accountName,input.applicationName,metadata.full_name,metadata.name].find(value=>typeof value==='string'&&value.trim()) as string|undefined;
 return {role:role as 'passenger'|'driver',name:name?.trim()||'',label:role==='driver'?'Driver':'Passenger'};
}
