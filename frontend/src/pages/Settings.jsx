import { useEffect, useState } from "react";

import { useAuth } from "../context/AuthContext";
import { useInventory } from "../context/InventoryContext";
import { ErrorMessage } from "../components/ErrorMessage";
import { revealFormErrors } from "../utils/revealFormErrors";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { Icon } from "../components/Icon";
import { PasswordSettings } from "../components/PasswordSettings";
import { initialsOf } from "../utils/formatters";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SHOP_FIELDS = ["name", "registration_number", "address", "phone", "email"];

const shopForm = (shop) => Object.fromEntries(SHOP_FIELDS.map((field) => [field, shop?.[field] || ""]));

export function Settings() {
  const { user, updateProfile } = useAuth();
  const { shop, updateShop } = useInventory();

  const [details, setDetails] = useState(() => shopForm(shop));
  const [profile, setProfile] = useState(() => ({ full_name: user.full_name || "", email: user.email || "" }));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const shopChanged = SHOP_FIELDS.some((field) => details[field].trim() !== (shop?.[field] || ""));
  const profileChanged =
    profile.full_name.trim() !== (user.full_name || "") || profile.email.trim().toLowerCase() !== (user.email || "");
  useLeaveGuard(shopChanged || profileChanged);

  useEffect(() => {
    if (!saved) return undefined;
    const timer = setTimeout(() => setSaved(false), 6000);
    return () => clearTimeout(timer);
  }, [saved]);

  const setShopField = (field) => (event) => {
    setDetails((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [`shop_${field}`]: undefined }));
    setError(null);
    setSaved(false);
  };

  const setProfileField = (field) => (event) => {
    setProfile((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setError(null);
    setSaved(false);
  };

  const save = async (event) => {
    event.preventDefault();
    setError(null);

    const found = {};
    const shopBlank = SHOP_FIELDS.every((field) => !details[field].trim()) && !shop?.name;
    if (!shopBlank && !details.name.trim()) found.shop_name = "The shop's name is required.";
    if (details.email.trim() && !EMAIL.test(details.email.trim())) found.shop_email = "Enter a valid shop email address.";
    if (!profile.full_name.trim()) found.full_name = "Your name is required.";
    if (!profile.email.trim()) {
      found.email = "An email address is required.";
    } else if (!EMAIL.test(profile.email.trim())) {
      found.email = "Enter a valid email address.";
    }
    setErrors(found);
    if (Object.keys(found).length) {
      revealFormErrors();
      return;
    }

    setSaving(true);
    try {
      if (!shopBlank && shopChanged) setDetails(shopForm(await updateShop(details)));
      if (profileChanged) {
        const account = await updateProfile({ full_name: profile.full_name.trim(), email: profile.email.trim() });
        setProfile({ full_name: account.full_name, email: account.email });
      }
      setSaved(true);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err.message);
      revealFormErrors();
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormPage
      breadcrumb={[{ label: "Account" }, { label: "Settings" }]}
      title="Settings"
      subtitle="Your shop's details, and your own account"
      onSave={save}
      saving={saving}
    >
      {error && <ErrorMessage message={error} />}
      {saved && (
        <div className="alert-banner-success" role="status">
          <Icon name="checkCircle" /> Your settings have been saved.
        </div>
      )}

      <FormSection
        title="Shop Details"
        description="Shown in the sidebar, at the top of exported reports and in emails to suppliers. Shared by everyone using the system."
      >
        <FormField label="Shop Name" htmlFor="shop_name" required error={errors.shop_name} span="2">
          <input
            id="shop_name"
            type="text"
            maxLength={150}
            placeholder="e.g. Kedai Runcit Yong Sdn Bhd"
            value={details.name}
            onChange={setShopField("name")}
            className={errors.shop_name ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Business Registration No. (SSM)" htmlFor="shop_registration">
          <input
            id="shop_registration"
            type="text"
            maxLength={50}
            placeholder="e.g. 202601012345"
            value={details.registration_number}
            onChange={setShopField("registration_number")}
          />
        </FormField>

        <FormField label="Phone" htmlFor="shop_phone">
          <input
            id="shop_phone"
            type="tel"
            maxLength={40}
            placeholder="e.g. 03-5639 1234"
            value={details.phone}
            onChange={setShopField("phone")}
          />
        </FormField>

        <FormField label="Shop Email" htmlFor="shop_email" error={errors.shop_email} span="2">
          <input
            id="shop_email"
            type="email"
            maxLength={200}
            placeholder="e.g. hello@kedaiyong.com"
            value={details.email}
            onChange={setShopField("email")}
            className={errors.shop_email ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Address" htmlFor="shop_address" span="3">
          <textarea
            id="shop_address"
            rows="2"
            maxLength={500}
            placeholder="Street, city, postcode, state"
            value={details.address}
            onChange={setShopField("address")}
          />
        </FormField>
      </FormSection>

      <FormSection title="Your Profile" description="The account you sign in with. Your name is used for the greeting and the signature of supplier emails.">
        <div className="form-field span-3">
          <div className="settings-identity">
            <span className="settings-avatar">{initialsOf(profile.full_name || user?.full_name)}</span>
            <span className="cell-primary-text">
              <span className="detail-title">{profile.full_name || "Unnamed user"}</span>
              <span className="cell-primary-sub">{profile.email}</span>
            </span>
          </div>
        </div>

        <FormField label="Full Name" htmlFor="full_name" required error={errors.full_name}>
          <input
            id="full_name"
            type="text"
            value={profile.full_name}
            onChange={setProfileField("full_name")}
            className={errors.full_name ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Email Address" htmlFor="email" required error={errors.email} hint="You sign in with this email. Supplier emails also open in Gmail from it, so a Gmail or Google Workspace address works best.">
          <input
            id="email"
            type="email"
            value={profile.email}
            onChange={setProfileField("email")}
            className={errors.email ? "input-error" : ""}
          />
        </FormField>
      </FormSection>

      <PasswordSettings />
    </FormPage>
  );
}
