import "server-only";
import {auth,currentUser} from "@clerk/nextjs/server";
import {cache} from "react";
import {OWNER_SCOPE,ownsWorkspace} from './owner';
export const getCurrentUser=cache(async()=>{
  const session=await auth();if(!session.userId)return null;
  const user=await currentUser();if(!user||user.id!==session.userId)return null;
  const primary=user.emailAddresses.find(address=>address.id===user.primaryEmailAddressId);
  if(!primary||!ownsWorkspace(primary.emailAddress,primary.verification?.status==="verified"))return null;
  return {userId:OWNER_SCOPE,email:primary.emailAddress.trim().toLowerCase(),name:user.fullName||"Abdullah"};
});
