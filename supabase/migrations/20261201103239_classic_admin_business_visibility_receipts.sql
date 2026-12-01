-- Classic admin UPDATE ... RETURNING must be allowed to read the resulting
-- inactive row. Keep the existing public/owner read and admin write policies.
CREATE POLICY "Admins can read inactive businesses"
ON public.businesses FOR SELECT
TO authenticated
USING (NOT is_active AND (SELECT public.has_role(auth.uid(), 'admin'::public.app_role)));
