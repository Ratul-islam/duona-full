import { jwtDecode } from "jwt-decode";

type AccessTokenClaims = {
  sub: string;
  role: "owner" | "user";
  exp: number;
};

type TokenUser = { id: string; role: AccessTokenClaims["role"]; exp: number };

/** Reads (without verifying) the account id and role from an access token. */
export const getUserFromToken = (token: string): TokenUser | null => {
  try {
    const { sub, role, exp } = jwtDecode<AccessTokenClaims>(token);
    return { id: sub, role, exp };
  } catch {
    return null;
  }
};
