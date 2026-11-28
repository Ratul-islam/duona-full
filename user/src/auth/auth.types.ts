export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};
export type ApiResponse<T> = {
  status: "success";
  message: string;
  data: T;
};

export type LoginResponse = ApiResponse<AuthTokens>;

export type AuthUser = {
  id: string;
  role: "owner" | "user";
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  /** Players: where they climb (optional; "" when not set). */
  city?: string;
  country?: string;
  gym?: string;
  avatar?: string;
  isVerified: boolean;
  authProviders: ("password" | "google")[];
  createdAt?: string;
};

export type ForgotPasswordRequest = {
  email: string;
}
export type ForgotPasswordResponse = {
  status: number;
  message: string;
}
export type ResetPasswordRequest = {
  resetToken:string;
  password: string;
};

export type ResetPasswordResponse = {
  email: string;
  password: string;
};


export type RegisterRequest = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
};

export type checkRequest = {
  email: string;
};

export type RegisterResponse = {
  message: string;
  data: {
    id: string;
    email: string;
  };
};



export type VerifyEmailOtpRequest = {

  email: string;
  code: string;
};

export type VerifyEmailOtpResponse = {
  message: string;
};

export type ResendOtpRequest = {
  email: string;
  type: string;
};

export type ResendOtpResponse = {
  message: string;
};