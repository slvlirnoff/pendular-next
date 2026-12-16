/** PDF in any spelling: SMAPI documents say PDF, the mocks and other gateways the MIME type. */
export const isPdf = (format: string | undefined) => /^(pdf|application\/pdf)$/i.test(format ?? '');
