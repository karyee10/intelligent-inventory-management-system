import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export function useSuccessMessage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [message, setMessage] = useState(location.state?.success || "");

  useEffect(() => {
    if (location.state?.success) navigate(location.pathname + location.search, { replace: true, state: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(""), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  return [message, setMessage];
}
