import { useEffect, useState } from 'react';
import { api, errorText } from '../app/api';

export function useResource<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setState({});
    void api<T>(path).then(
      (data) => { if (active) setState({ data }); },
      (error: unknown) => { if (active) setState({ error: errorText(error) }); },
    );
    return () => { active = false; };
  }, [path, attempt]);
  return { ...state, refresh: () => refresh((value) => value + 1) };
}
