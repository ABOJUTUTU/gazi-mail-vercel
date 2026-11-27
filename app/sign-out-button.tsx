"use client";
import {useClerk} from "@clerk/nextjs";
import {useState} from "react";
export function SignOutButton(){const {signOut}=useClerk();const [error,setError]=useState("");const [busy,setBusy]=useState(false);return <div><button className="text-button" disabled={busy} onClick={()=>{setBusy(true);void signOut({redirectUrl:"/login"}).catch(()=>{setBusy(false);setError("Could not sign out. Please try again.");});}}>{busy?"Signing out…":"Sign out"}</button>{error&&<p role="alert">{error}</p>}</div>;}
