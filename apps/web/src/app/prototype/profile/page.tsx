'use client';

import { Button, Card, CardBody, CardTitle, Input } from '@tag-manager/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';

export default function ProfilePage() {
  const { user, isAuthenticated, signOut, updateProfile, isLoading } = useAuth();
  const router = useRouter();
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [updateSuccess, setUpdateSuccess] = useState(false);
  const [error, setError] = useState('');

  // Redirect to auth page if not authenticated
  if (!isAuthenticated && !isLoading) {
    router.push('/prototype/auth');
    return null;
  }

  // Show loading state while checking authentication
  if (isLoading) {
    return (
      <div className="container mx-auto py-12 px-4 flex justify-center">
        <div className="loading loading-spinner loading-lg"></div>
      </div>
    );
  }

  const handleSignOut = async () => {
    await signOut();
    router.push('/prototype/auth');
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setUpdateSuccess(false);

    try {
      await updateProfile({ name, email });
      setIsEditing(false);
      setUpdateSuccess(true);

      // Clear success message after 3 seconds
      setTimeout(() => {
        setUpdateSuccess(false);
      }, 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile');
    }
  };

  return (
    <div className="container mx-auto py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-3xl font-bold text-center mb-8">Profile Settings</h1>

        {/* Profile Card */}
        <Card variant="bordered" className="mb-8">
          <CardBody>
            <div className="flex flex-col md:flex-row items-center gap-6">
              <div className="avatar">
                <div className="w-24 rounded-full ring ring-primary ring-offset-base-100 ring-offset-2">
                  <img
                    src={user?.avatar || 'https://api.dicebear.com/7.x/avataaars/svg?seed=default'}
                    alt="Profile"
                  />
                </div>
              </div>

              <div className="flex-1">
                <h2 className="text-2xl font-bold">{user?.name}</h2>
                <p className="text-gray-600">{user?.email}</p>

                <div className="mt-4 flex gap-2">
                  <Button
                    variant="primary"
                    buttonStyle="outline"
                    size="sm"
                    onClick={() => setIsEditing(true)}
                  >
                    Edit Profile
                  </Button>
                  <Button variant="error" buttonStyle="outline" size="sm" onClick={handleSignOut}>
                    Sign Out
                  </Button>
                </div>
              </div>
            </div>
          </CardBody>
        </Card>

        {/* Edit Profile Form */}
        {isEditing && (
          <Card variant="bordered">
            <CardBody>
              <CardTitle className="mb-4">Edit Profile</CardTitle>

              {error && (
                <div className="alert alert-error mb-4">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="stroke-current shrink-0 h-6 w-6"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleUpdateProfile} className="space-y-4">
                <Input
                  label="Full Name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />

                <Input
                  label="Email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />

                <div className="flex justify-end gap-2">
                  <Button
                    variant="neutral"
                    buttonStyle="outline"
                    onClick={() => setIsEditing(false)}
                  >
                    Cancel
                  </Button>
                  <Button variant="primary" type="submit" loading={isLoading}>
                    Save Changes
                  </Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}

        {/* Success Message */}
        {updateSuccess && (
          <div className="alert alert-success mt-4">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="stroke-current shrink-0 h-6 w-6"
              fill="none"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span>Profile updated successfully!</span>
          </div>
        )}

        {/* Account Settings */}
        <Card variant="bordered" className="mt-8">
          <CardBody>
            <CardTitle className="mb-4">Account Settings</CardTitle>

            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <div>
                  <h3 className="font-medium">Two-Factor Authentication</h3>
                  <p className="text-sm text-gray-600">
                    Add an extra layer of security to your account
                  </p>
                </div>
                <div className="form-control">
                  <input type="checkbox" className="toggle toggle-primary" />
                </div>
              </div>

              <div className="divider"></div>

              <div className="flex justify-between items-center">
                <div>
                  <h3 className="font-medium">Email Notifications</h3>
                  <p className="text-sm text-gray-600">Receive email updates about your account</p>
                </div>
                <div className="form-control">
                  <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                </div>
              </div>

              <div className="divider"></div>

              <div className="flex justify-between items-center">
                <div>
                  <h3 className="font-medium text-error">Delete Account</h3>
                  <p className="text-sm text-gray-600">
                    Permanently delete your account and all data
                  </p>
                </div>
                <Button variant="error" size="sm">
                  Delete Account
                </Button>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
