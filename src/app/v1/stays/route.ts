import { handleCreateStay, handleListStays } from '@/modules/verse';

export const dynamic = 'force-dynamic';

export const GET = handleListStays;
export const POST = handleCreateStay;
