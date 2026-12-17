// Copy to config.js. Keep the copy private because it includes a viewer token.
window.FRAME_CONFIG = {
  gridUrl: 'https://smart-frame.YOUR-SUBDOMAIN.workers.dev/grid',
  viewerToken: 'YOUR-VIEWER-TOKEN',
  // Optional. Omit location to hide the frame's weather and forecast.
  location: { name: 'Your town', latitude: 49.28, longitude: -123.12, country: 'Canada' },
  // Optional. Local 24-hour clock. Equal values disable quiet hours.
  quietHours: { from: 22, until: 7 },
  // Up to nine people. Match each id to the id used to issue their check-in code.
  people: [
    {
      id: 'sam',
      name: 'Sam',
      photo: 'photos/sam.jpg', // Optional. The app also supports JPEG and PNG.
      homeTowns: [{ town: 'Vancouver', country: 'Canada' }],
      studyTowns: [{ town: 'Victoria', country: 'Canada' }],
      birthday: '06-15' // Optional, MM-DD. No birth year.
    }
  ]
};
