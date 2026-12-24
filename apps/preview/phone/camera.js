// Stands in for expo-camera: shows and takes a drawn sample picture, so no real camera is needed.
const React = require('react');
const { View, Image } = require('react-native');

const FACE = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 300 400"><rect width="300" height="400" fill="#DCE6FF"/><path d="M0 270h40v-90h50v60h36V130h54v80h40v-50h44v110h36v130H0z" fill="#fff"/><path d="M52 400c4-84 48-118 98-118s94 34 98 118z" fill="#1746FF"/><rect x="128" y="234" width="44" height="58" rx="20" fill="#B98562"/><ellipse cx="150" cy="188" rx="56" ry="68" fill="#C99674"/><path d="M92 180c-4-62 28-84 60-84 36 0 60 24 56 86-10-30-26-42-56-42-32 0-50 12-60 40z" fill="#2A1E1A"/><circle cx="130" cy="188" r="5" fill="#2A1E1A"/><circle cx="170" cy="188" r="5" fill="#2A1E1A"/><path d="M130 222q20 16 40 0" fill="none" stroke="#7A3F2A" stroke-width="5" stroke-linecap="round"/><text x="150" y="386" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#fff">SAMPLE PHOTO</text></svg>';
const CARD = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 400 300"><rect width="400" height="300" fill="#8A7B66"/><g transform="rotate(-3 200 150)"><rect x="40" y="50" width="320" height="200" rx="14" fill="#F6F3EA"/><rect x="40" y="50" width="320" height="42" rx="14" fill="#0B6B42"/><text x="58" y="78" font-family="sans-serif" font-size="18" font-weight="700" fill="#fff">SAMPLE CARD</text><rect x="58" y="108" width="80" height="100" rx="8" fill="#0B6B42" opacity=".25"/><circle cx="98" cy="146" r="18" fill="#0B6B42"/><path d="M68 208c4-38 56-38 60 0z" fill="#0B6B42"/><g fill="#5A6078"><rect x="158" y="112" width="170" height="11" rx="5"/><rect x="158" y="138" width="120" height="11" rx="5"/><rect x="158" y="164" width="150" height="11" rx="5"/></g><rect x="158" y="190" width="130" height="18" rx="5" fill="#0B6B42"/></g></svg>';
const uri = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);

const CameraView = React.forwardRef(function CameraView({ facing, style }, ref) {
  const src = uri(facing === 'front' ? FACE : CARD);
  React.useImperativeHandle(ref, () => ({
    takePictureAsync: () => new Promise((ok, no) => {
      const img = new window.Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        ok({ uri: c.toDataURL('image/jpeg', 0.7), width: c.width, height: c.height });
      };
      img.onerror = () => no(new Error('No photo'));
      img.src = src;
    }),
  }), [src]);
  return React.createElement(View, { style: [{ flex: 1 }, style] }, React.createElement(Image, { source: { uri: src }, resizeMode: 'cover', style: { flex: 1 } }));
});
module.exports = { __esModule: true, CameraView, useCameraPermissions: () => [{ granted: true, status: 'granted', canAskAgain: true }, async () => ({ granted: true })] };
