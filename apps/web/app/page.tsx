import { redirect } from 'next/navigation';

// Overview is the start page for every office login.
export default function Home() {
  redirect('/overview');
}
