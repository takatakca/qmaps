import { Navigate, useLocation } from "react-router-dom";

// These legacy URLs deliberately keep separate login and sign-up intents.
const MerchantAuth = () => {
  const { pathname } = useLocation();
  const isRegistration = /^\/merchant\/register\/?$/i.test(pathname);
  return <Navigate to={isRegistration ? "/auth?role=merchant&mode=signup" : "/auth?role=merchant"} replace />;
};

export default MerchantAuth;
