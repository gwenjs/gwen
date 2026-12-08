import { Physics3DErrorCodes } from "../errors.generated";

/** Error codes emitted by the GWEN Physics3D plugin. */
export { Physics3DErrorCodes };

/** Type of a Physics3D error code string. */
export type Physics3DErrorCode = (typeof Physics3DErrorCodes)[keyof typeof Physics3DErrorCodes];
