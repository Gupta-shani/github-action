import { groupFiles } from './file-reader';

const file = (name: string) => new File(['x'], name);

describe('groupFiles', () => {
  it('uploads every ZIP, KML, KMZ and GeoJSON on its own, named after the file', () => {
    const groups = groupFiles([
      file('ward_boundaries.zip'),
      file('schools.kml'),
      file('a.kmz'),
      file('b.geojson'),
    ]);
    expect(groups.map((group) => group.title)).toEqual(['ward boundaries', 'schools', 'a', 'b']);
    expect(groups.every((group) => !group.problem)).toBe(true);
  });

  it('keeps the files of one Shapefile together, and two Shapefiles apart', () => {
    const groups = groupFiles(
      [
        'roads.shp',
        'roads.shx',
        'roads.dbf',
        'roads.prj',
        'rivers.shp',
        'rivers.shx',
        'rivers.dbf',
      ].map(file),
    );
    expect(groups.map((group) => [group.title, group.files.length])).toEqual([
      ['roads', 4],
      ['rivers', 3],
    ]);
    expect(groups.every((group) => !group.problem)).toBe(true);
  });

  it('says which part of a Shapefile is missing', () => {
    const [group] = groupFiles([file('roads.shp'), file('roads.prj')]);
    expect(group?.problem).toContain('.shx, .dbf');
  });

  it('refuses a file type it does not know', () => {
    expect(groupFiles([file('notes.docx')])[0]?.problem).toContain('not supported');
  });
});
