export const OWNER_SCOPE="gazi-mail-owner";
export function ownerEmail(){return (process.env.GAZI_MAIL_OWNER_EMAIL||"owner@example.com").trim().toLowerCase();}
export function ownsWorkspace(email:string,verified:boolean){return verified&&email.trim().toLowerCase()===ownerEmail();}
