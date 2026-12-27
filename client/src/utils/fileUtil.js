import toast from 'react-hot-toast';
import axios from '../api/axios';

/**
 * Open a private PDF in a new tab. Files need the login token, so they are
 * fetched through the API rather than linked to directly.
 * kind: 'resume' (id = student id) or 'offer' (id = application id).
 */
export const openPrivateFile = async (kind, id) => {
  // Open the tab during the click itself; browsers block it after an await.
  const tab = window.open('', '_blank');
  try {
    const { data } = await axios.get(`/files/${kind}/${id}`, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.location.assign(url);
    }
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  } catch (error) {
    if (tab) tab.close();
    toast.error(error.response?.status === 404
      ? 'This file is no longer available. Please upload it again.'
      : 'Could not open the file. Please try again.');
  }
};
