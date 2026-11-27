import {auth} from '@clerk/nextjs/server';
import {redirect} from 'next/navigation';
import {getCurrentUser} from '../lib/auth';
import {ownerEmail} from '../lib/owner';
import {EmailAuthForm} from './email-auth-form';
import {SignOutButton} from './sign-out-button';
import './auth.css';
export default async function AuthScreen({mode}:{mode:'login'|'signup'}){
 const owner=await getCurrentUser();if(owner)redirect('/');
 const session=await auth();
 return <main className="mail-auth"><section className="mail-auth-story"><a href="/" className="auth-wordmark">GAZI <span>MAIL</span></a><div><span className="auth-eyebrow">A LITTLE MORE INTENTIONAL</span><h1>Your next<br/>conversation<br/>starts here.</h1><p>A private home for your contacts, considered proposals, and the conversations that follow.</p><div className="auth-promise">One thoughtful email.<br/>One real conversation.</div></div><small>Gazi Dev · Private mail workspace</small></section><section className="mail-auth-panel"><div className="mail-auth-card"><span className="auth-eyebrow">YOUR PRIVATE WORKSPACE</span><h2>{mode==='signup'?'Create your account':'Welcome back.'}</h2><p>{mode==='signup'?'Create your owner account and verify your email to open Gazi Mail.':'Sign in with your email and password to pick up where you left off.'}</p>{session.userId?<><div className="auth-error" role="alert">This private workspace requires the owner’s verified primary email. Sign out and use the owner account.</div><SignOutButton/></>:<><EmailAuthForm mode={mode} target="/" ownerEmail={ownerEmail()}/><p className="auth-switch">{mode==='signup'?'Already have an account?':'First time here?'} <a href={mode==='signup'?'/login':'/signup'}>{mode==='signup'?'Log in':'Create owner account'}</a></p></>}<p className="auth-security">Your workspace is restricted to its owner. Signing in does not send emails.</p></div></section></main>;
}
