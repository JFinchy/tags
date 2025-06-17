import React from 'react';
import { PopupApp } from '../components/popup-app';
import '../styles/popup.css';
import { StagewiseToolbar } from "@stagewise/toolbar-react";
import { ReactPlugin } from "@stagewise-plugins/react";

// WXT popup entrypoint - export the React component as arrow function
const Popup = () => {
  return (
    <>
      <StagewiseToolbar config={{ plugins: [ReactPlugin] }} />
      <PopupApp />
    </>
  );
};

export default Popup; 