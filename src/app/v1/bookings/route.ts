import { handleBookingReaderStatus, handleReadBookings } from '@/modules/media';

export const dynamic = 'force-dynamic';

export const GET = handleBookingReaderStatus;
export const POST = handleReadBookings;
