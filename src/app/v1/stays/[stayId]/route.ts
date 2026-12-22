import { handleDeleteStay, handleUpdateStay } from '@/modules/verse';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ stayId: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateStay(request, (await context.params).stayId);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteStay(request, (await context.params).stayId);
}
