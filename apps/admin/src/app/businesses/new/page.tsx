import { platformCan } from '@peach/core/tenancy';
import { notFound } from 'next/navigation';
import { requirePlatformAdmin } from '@/lib/auth';
import { CreateBusinessForm } from './form';

export const dynamic = 'force-dynamic';

export default async function NewBusinessPage() {
  const actor = await requirePlatformAdmin();
  if (!platformCan(actor, 'businesses.manage')) notFound();
  return (
    <main className="auth">
      <h1>New business</h1>
      <CreateBusinessForm />
    </main>
  );
}
