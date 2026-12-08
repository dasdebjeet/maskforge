import type { AnnotationClass, AnnotationRecord, DatasetRecord, DatasetExportRecord, DatasetSplit, DatasetSplitConfig, ImagePreviewRecord, ImageRecord, ProjectDatasetLink, ProjectRecord, StoredAnnotationRecord } from "../features/datasets/types";
import { validatePredictionCandidate, type PredictionCandidate, type PredictionReviewStatus } from "../features/models/modelTypes";

const DATABASE_NAME = "maskforge-local";
const DATABASE_VERSION = 7;
let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("This browser does not support IndexedDB."));
      return;
    }
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("datasets")) {
        const store = db.createObjectStore("datasets", { keyPath: "id" });
        store.createIndex("projectId", "projectId", { unique: false });
      }
      let imagesStore: IDBObjectStore;
      if (!db.objectStoreNames.contains("images")) {
        imagesStore = db.createObjectStore("images", { keyPath: "id" });
        imagesStore.createIndex("projectId", "projectId", { unique: false });
        imagesStore.createIndex("datasetId", "datasetId", { unique: false });
      } else {
        imagesStore = transaction!.objectStore("images");
      }
      if (!db.objectStoreNames.contains("imageOriginals")) {
        db.createObjectStore("imageOriginals", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("annotations")) {
        db.createObjectStore("annotations", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("projectDatasetLinks")) {
        db.createObjectStore("projectDatasetLinks", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("projectAnnotations")) {
        db.createObjectStore("projectAnnotations", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("projectImageWorkflow")) {
        db.createObjectStore("projectImageWorkflow", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("modelPredictions")) {
        db.createObjectStore("modelPredictions", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("datasetExports")) {
        const exports = db.createObjectStore("datasetExports", { keyPath: "id" });
        exports.createIndex("datasetId", "datasetId", { unique: false });
        exports.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (event.oldVersion < 5 && event.oldVersion > 0) {
        const workflowCursor = imagesStore.openCursor();
        workflowCursor.onsuccess = () => {
          const cursor = workflowCursor.result;
          if (!cursor) return;
          const image = cursor.value as ImagePreviewRecord;
          if (image.projectId && image.workflowStatus) {
            transaction!.objectStore("projectImageWorkflow").put({
              id: image.projectId + ":" + image.id,
              projectId: image.projectId,
              imageId: image.id,
              status: image.workflowStatus,
              updatedAt: image.workflowUpdatedAt ?? Date.now(),
            });
          }
          cursor.continue();
        };
      }
      if (event.oldVersion < 4 && event.oldVersion > 0) {
        const datasets = transaction!.objectStore("datasets");
        const links = transaction!.objectStore("projectDatasetLinks");
        const datasetCursor = datasets.openCursor();
        datasetCursor.onsuccess = () => {
          const cursor = datasetCursor.result;
          if (!cursor) return;
          const dataset = cursor.value as DatasetRecord;
          if (dataset.projectId) {
            const projectIds = [...new Set([...(dataset.projectIds ?? []), dataset.projectId])];
            cursor.update({ ...dataset, projectIds });
            links.put({ id: dataset.projectId + ":" + dataset.id, projectId: dataset.projectId, datasetId: dataset.id, createdAt: dataset.createdAt } as ProjectDatasetLink);
          }
          cursor.continue();
        };
        const imageCursor = imagesStore.openCursor();
        imageCursor.onsuccess = () => {
          const cursor = imageCursor.result;
          if (!cursor) return;
          const image = cursor.value as ImagePreviewRecord;
          cursor.update({
            ...image,
            projectIds: [...new Set([...(image.projectIds ?? []), image.projectId])],
            datasetIds: [...new Set([...(image.datasetIds ?? []), image.datasetId])],
            splitByDataset: image.splitByDataset ?? { [image.datasetId]: "unassigned" },
          });
          cursor.continue();
        };
        const annotationCursor = transaction!.objectStore("annotations").openCursor();
        annotationCursor.onsuccess = () => {
          const cursor = annotationCursor.result;
          if (!cursor) return;
          const annotation = cursor.value as AnnotationRecord;
          const imageRequest = imagesStore.get(annotation.imageId);
          imageRequest.onsuccess = () => {
            const image = imageRequest.result as ImagePreviewRecord | undefined;
            if (image?.projectId) {
              transaction!.objectStore("projectAnnotations").put({
                ...annotation, projectId: image.projectId, id: image.projectId + ":" + annotation.imageId,
              });
            }
          };
          cursor.continue();
        };
      }

      // Version 1 stored originals and thumbnails together. Split them during
      // upgrade so routine gallery reads never materialize original image blobs.
      if (event.oldVersion < 2 && event.oldVersion > 0) {
        const originals = transaction!.objectStore("imageOriginals");
        const cursorRequest = imagesStore.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const legacy = cursor.value as ImageRecord;
          originals.put({ id: legacy.id, blob: legacy.original });
          const { original: _original, ...preview } = legacy;
          cursor.update(preview);
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        databasePromise = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      databasePromise = undefined;
      reject(request.error ?? new Error("Could not open local storage."));
    };
    request.onblocked = () => reject(new Error("Close other maskforge tabs to upgrade local storage."));
  });
  return databasePromise;
}

function readAll<T>(storeName: "projects" | "datasets" | "images"): Promise<T[]> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error ?? new Error("Could not read local storage."));
  }));
}

function writeOne<T extends { id: string }>(storeName: "projects" | "datasets", value: T): Promise<void> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save local data."));
    tx.onabort = () => reject(tx.error ?? new Error("Local save was aborted."));
  }));
}

export const saveProject = (value: ProjectRecord) => writeOne("projects", value);
export async function saveDataset(value: DatasetRecord): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["datasets", "projectDatasetLinks"], "readwrite");
    const projectIds = [...new Set([...(value.projectIds ?? []), ...(value.projectId ? [value.projectId] : [])])];
    tx.objectStore("datasets").put({ ...value, projectIds });
    projectIds.forEach(projectId => tx.objectStore("projectDatasetLinks").put({
      id: projectId + ":" + value.id, projectId, datasetId: value.id, createdAt: value.createdAt,
    } as ProjectDatasetLink));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save the dataset."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset save was aborted."));
  });
}
/** Rename a collection without changing its memberships or linked projects. */
export async function renameDataset(datasetId: string, name: string, description: string): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("Enter a name for this dataset.");
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("datasets", "readwrite");
    const store = tx.objectStore("datasets");
    const request = store.get(datasetId);
    let failure: Error | undefined;
    request.onsuccess = () => {
      const dataset = request.result as DatasetRecord | undefined;
      if (!dataset) { failure = new Error("The dataset could not be found."); tx.abort(); return; }
      store.put({ ...dataset, name: cleanName, description: description.trim(), updatedAt: Date.now() });
    };
    request.onerror = () => { failure = request.error ?? new Error("Could not load the dataset."); tx.abort(); };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("Could not rename the dataset."));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Dataset rename was cancelled."));
  });
}

/**
 * Delete a collection and its project links/snapshots while preserving global image
 * originals and any memberships those images have in other collections.
 */
export async function deleteDataset(datasetId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["datasets", "images", "projectDatasetLinks", "datasetExports"], "readwrite");
    const datasets = tx.objectStore("datasets");
    const datasetRequest = datasets.get(datasetId);
    let failure: Error | undefined;
    datasetRequest.onsuccess = () => {
      if (!datasetRequest.result) { failure = new Error("The dataset could not be found."); tx.abort(); return; }
      datasets.delete(datasetId);

      const imageCursor = tx.objectStore("images").openCursor();
      imageCursor.onsuccess = () => {
        const cursor = imageCursor.result;
        if (!cursor) return;
        const image = cursor.value as ImagePreviewRecord;
        const memberships = image.datasetIds ?? [image.datasetId];
        if (memberships.includes(datasetId)) {
          const nextMemberships = memberships.filter(id => id !== datasetId);
          const nextSplits = { ...(image.splitByDataset ?? {}) };
          delete nextSplits[datasetId];
          cursor.update({
            ...image,
            datasetId: image.datasetId === datasetId ? (nextMemberships[0] ?? "") : image.datasetId,
            datasetIds: nextMemberships,
            splitByDataset: nextSplits,
          });
        }
        cursor.continue();
      };

      const linkCursor = tx.objectStore("projectDatasetLinks").openCursor();
      linkCursor.onsuccess = () => {
        const cursor = linkCursor.result;
        if (!cursor) return;
        if ((cursor.value as ProjectDatasetLink).datasetId === datasetId) cursor.delete();
        cursor.continue();
      };

      const exportIndex = tx.objectStore("datasetExports").index("datasetId");
      const exportCursor = exportIndex.openCursor(IDBKeyRange.only(datasetId));
      exportCursor.onsuccess = () => {
        const cursor = exportCursor.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
    };
    datasetRequest.onerror = () => { failure = datasetRequest.error ?? new Error("Could not load the dataset."); tx.abort(); };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("Could not delete the dataset."));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Dataset deletion was cancelled."));
  });
}

export const getProjects = () => readAll<ProjectRecord>("projects");
export const getDatasets = () => readAll<DatasetRecord>("datasets");
export const getImages = () => readAll<ImagePreviewRecord>("images");

export async function getOriginalImage(imageId: string): Promise<Blob | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("imageOriginals", "readonly")
      .objectStore("imageOriginals").get(imageId);
    request.onsuccess = () => resolve((request.result as { blob: Blob } | undefined)?.blob);
    request.onerror = () => reject(request.error ?? new Error("Could not load the original image."));
  });
}

export async function getAnnotation(imageId: string, projectId?: string): Promise<StoredAnnotationRecord | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const storeName = projectId ? "projectAnnotations" : "annotations";
    const key = projectId ? projectId + ":" + imageId : imageId;
    const request = db.transaction(storeName, "readonly").objectStore(storeName).get(key);
    request.onsuccess = () => {
      const value = request.result as StoredAnnotationRecord | undefined;
      resolve(value);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the annotation."));
  });
}

export async function saveAnnotation(annotation: AnnotationRecord): Promise<void> {
  const db = await openDatabase();
  const projectId = annotation.projectId;
  const storeName = projectId ? "projectAnnotations" : "annotations";
  const stored = projectId ? { ...annotation, id: projectId + ":" + annotation.imageId } : annotation;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(projectId ? [storeName, "images", "projectImageWorkflow"] : [storeName, "images"], "readwrite");
    tx.objectStore(storeName).put(stored);
    if (projectId) {
      tx.objectStore("projectImageWorkflow").put({
        id: projectId + ":" + annotation.imageId, projectId, imageId: annotation.imageId,
        status: "in-progress", updatedAt: Date.now(),
      });
    } else {
      const images = tx.objectStore("images");
      const request = images.get(annotation.imageId);
      request.onsuccess = () => {
        const image = request.result as ImagePreviewRecord | undefined;
        if (image) images.put({ ...image, workflowStatus: "in-progress", workflowUpdatedAt: Date.now() });
      };
      request.onerror = () => reject(request.error ?? new Error("Could not update image workflow metadata."));
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save the annotation."));
    tx.onabort = () => reject(tx.error ?? new Error("Annotation save was aborted."));
  });
}

export async function saveImages(images: ImageRecord[]): Promise<void> {
  if (!images.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "imageOriginals"], "readwrite");
    const previews = tx.objectStore("images");
    const originals = tx.objectStore("imageOriginals");
    images.forEach(({ original, ...preview }) => {
      const normalized = {
        ...preview,
        projectIds: [...new Set([...(preview.projectIds ?? []), preview.projectId])],
        datasetIds: [...new Set([...(preview.datasetIds ?? []), preview.datasetId])],
        splitByDataset: preview.splitByDataset ?? { [preview.datasetId]: "unassigned" as DatasetSplit },
      };
      previews.put(normalized);
      originals.put({ id: preview.id, blob: original });
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save imported images."));
    tx.onabort = () => reject(tx.error ?? new Error("Image import was aborted."));
  });
}

export async function getStorageEstimate() {
  if (!navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}


export async function saveAnnotations(annotations: AnnotationRecord[], projectId?: string): Promise<void> {
  if (!annotations.length) return;
  const db = await openDatabase();
  const storeName = projectId ? "projectAnnotations" : "annotations";
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    annotations.forEach((annotation) => {
      const owner = projectId ?? annotation.projectId;
      store.put(owner ? { ...annotation, projectId: owner, id: owner + ":" + annotation.imageId } : annotation);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save imported annotations."));
    tx.onabort = () => reject(tx.error ?? new Error("Annotation import transaction was aborted."));
  });
}


export async function getProject(projectId: string): Promise<ProjectRecord | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("projects", "readonly").objectStore("projects").get(projectId);
    request.onsuccess = () => resolve(request.result as ProjectRecord | undefined);
    request.onerror = () => reject(request.error ?? new Error("Could not load the project."));
  });
}

export async function saveProjectClasses(projectId: string, classes: AnnotationClass[]): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("projects", "readwrite");
    const store = tx.objectStore("projects");
    const request = store.get(projectId);
    request.onsuccess = () => {
      const project = request.result as ProjectRecord | undefined;
      if (!project) {
        tx.abort();
        reject(new Error("The project could not be found while saving its classes."));
        return;
      }
      store.put({ ...project, classes, updatedAt: Date.now() });
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load project classes."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save project classes."));
    tx.onabort = () => reject(tx.error ?? new Error("Project class save was aborted."));
  });
}

/** Atomically removes a project class and persists the cleaned annotations for every image. */
export async function deleteProjectClassData(projectId: string, classes: AnnotationClass[], annotations: StoredAnnotationRecord[]): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["projects", "projectAnnotations"], "readwrite");
    const projects = tx.objectStore("projects");
    const request = projects.get(projectId);
    request.onsuccess = () => {
      const project = request.result as ProjectRecord | undefined;
      if (!project) {
        tx.abort();
        reject(new Error("The project could not be found while deleting its class."));
        return;
      }
      projects.put({ ...project, classes, updatedAt: Date.now() });
      const store = tx.objectStore("projectAnnotations");
      annotations.forEach((annotation) => store.put(annotation));
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the project before deleting its class."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not delete the class and its annotations."));
    tx.onabort = () => reject(tx.error ?? new Error("Class deletion was cancelled."));
  });
}


/** Atomically merges one project class into another and persists every affected image annotation. */
export async function mergeProjectClassData(projectId: string, classes: AnnotationClass[], annotations: StoredAnnotationRecord[]): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["projects", "projectAnnotations"], "readwrite");
    const projects = tx.objectStore("projects");
    const request = projects.get(projectId);
    request.onsuccess = () => {
      const project = request.result as ProjectRecord | undefined;
      if (!project) {
        tx.abort();
        reject(new Error("The project could not be found while merging classes."));
        return;
      }
      projects.put({ ...project, classes, updatedAt: Date.now() });
      const store = tx.objectStore("projectAnnotations");
      annotations.forEach((annotation) => store.put(annotation));
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the project before merging classes."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not merge project classes."));
    tx.onabort = () => reject(tx.error ?? new Error("Class merge was aborted."));
  });
}


/** Remove project-specific work and links without deleting shared datasets or global images. */
export async function deleteProjectData(projectId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["projects", "projectDatasetLinks", "projectAnnotations", "projectImageWorkflow", "datasets"], "readwrite");
    tx.objectStore("projects").delete(projectId);
    const links = tx.objectStore("projectDatasetLinks");
    const linkCursor = links.openCursor();
    linkCursor.onsuccess = () => {
      const cursor = linkCursor.result;
      if (!cursor) return;
      const link = cursor.value as ProjectDatasetLink;
      if (link.projectId === projectId) {
        links.delete(link.id);
        const datasetRequest = tx.objectStore("datasets").get(link.datasetId);
        datasetRequest.onsuccess = () => {
          const dataset = datasetRequest.result as DatasetRecord | undefined;
          if (dataset) tx.objectStore("datasets").put({
            ...dataset,
            projectIds: (dataset.projectIds ?? (dataset.projectId ? [dataset.projectId] : [])).filter(id => id !== projectId),
          });
        };
      }
      cursor.continue();
    };
    const annotations = tx.objectStore("projectAnnotations");
    const annotationCursor = annotations.openCursor();
    annotationCursor.onsuccess = () => {
      const cursor = annotationCursor.result;
      if (!cursor) return;
      if ((cursor.value as AnnotationRecord).projectId === projectId) cursor.delete();
      cursor.continue();
    };
    const workflowCursor = tx.objectStore("projectImageWorkflow").openCursor();
    workflowCursor.onsuccess = () => {
      const cursor = workflowCursor.result;
      if (!cursor) return;
      if ((cursor.value as { projectId: string }).projectId === projectId) cursor.delete();
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not delete the project workspace."));
    tx.onabort = () => reject(tx.error ?? new Error("Project deletion was cancelled."));
  });
}


/** Persist image-level annotation workflow state without coupling it to geometry. */
export async function getImageWorkflow(imageId: string, projectId: string): Promise<import("../features/datasets/types").ImageWorkflowStatus | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("projectImageWorkflow", "readonly").objectStore("projectImageWorkflow").get(projectId + ":" + imageId);
    request.onsuccess = () => resolve((request.result as { status: import("../features/datasets/types").ImageWorkflowStatus } | undefined)?.status);
    request.onerror = () => reject(request.error ?? new Error("Could not load project image workflow status."));
  });
}

/** Read all project-scoped image workflow statuses in one IndexedDB transaction. */
export async function getProjectImageWorkflows(projectId: string): Promise<Record<string, import("../features/datasets/types").ImageWorkflowStatus>> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("projectImageWorkflow", "readonly").objectStore("projectImageWorkflow").getAll();
    request.onsuccess = () => {
      const records = request.result as Array<{
        projectId: string;
        imageId: string;
        status: import("../features/datasets/types").ImageWorkflowStatus;
      }>;
      resolve(Object.fromEntries(records
        .filter(record => record.projectId === projectId)
        .map(record => [record.imageId, record.status])));
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load project image workflow statuses."));
  });
}

export async function updateImageWorkflow(imageId: string, workflowStatus: import("../features/datasets/types").ImageWorkflowStatus, projectId?: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const storeName = projectId ? "projectImageWorkflow" : "images";
    const tx = db.transaction(storeName, "readwrite");
    if (projectId) {
      tx.objectStore(storeName).put({ id: projectId + ":" + imageId, projectId, imageId, status: workflowStatus, updatedAt: Date.now() });
    } else {
      const store = tx.objectStore("images");
      const request = store.get(imageId);
      request.onsuccess = () => {
        const image = request.result as ImagePreviewRecord | undefined;
        if (!image) { tx.abort(); reject(new Error("The image could not be found.")); return; }
        store.put({ ...image, workflowStatus, workflowUpdatedAt: Date.now() });
      };
      request.onerror = () => reject(request.error ?? new Error("Could not load image metadata."));
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not update image workflow status."));
    tx.onabort = () => reject(tx.error ?? new Error("Image workflow update was aborted."));
  });
}

/** Delete global image assets, all dataset memberships and all project annotation variants. */
export async function deleteImageData(imageIds: string[]): Promise<void> {
  if (!imageIds.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "imageOriginals", "projectAnnotations", "projectImageWorkflow", "annotations", "datasets", "modelPredictions"], "readwrite");
    const images = tx.objectStore("images"), originals = tx.objectStore("imageOriginals");
    const selected = new Set(imageIds);
    const imageRequest = images.getAll();
    imageRequest.onsuccess = () => {
      const records = imageRequest.result as ImagePreviewRecord[];
      const removedByDataset = new Map<string, number>();
      records.forEach(image => {
        if (!selected.has(image.id)) return;
        images.delete(image.id);
        originals.delete(image.id);
        (image.datasetIds ?? [image.datasetId]).forEach(datasetId => removedByDataset.set(datasetId, (removedByDataset.get(datasetId) ?? 0) + 1));
        tx.objectStore("annotations").delete(image.id);
      });
      removedByDataset.forEach((removed, datasetId) => {
        const request = tx.objectStore("datasets").get(datasetId);
        request.onsuccess = () => {
          const dataset = request.result as DatasetRecord | undefined;
          if (dataset) tx.objectStore("datasets").put({ ...dataset, imageCount: Math.max(0, dataset.imageCount - removed) });
        };
      });
    };
    imageRequest.onerror = () => reject(imageRequest.error ?? new Error("Could not read images for deletion."));
    const annotationCursor = tx.objectStore("projectAnnotations").openCursor();
    annotationCursor.onsuccess = () => {
      const cursor = annotationCursor.result;
      if (!cursor) return;
      if (selected.has((cursor.value as AnnotationRecord).imageId)) cursor.delete();
      cursor.continue();
    };
    const workflowCursor = tx.objectStore("projectImageWorkflow").openCursor();
    workflowCursor.onsuccess = () => {
      const cursor = workflowCursor.result;
      if (!cursor) return;
      if (selected.has((cursor.value as { imageId: string }).imageId)) cursor.delete();
      cursor.continue();
    };
    const predictionCursor = tx.objectStore("modelPredictions").openCursor();
    predictionCursor.onsuccess = () => {
      const cursor = predictionCursor.result;
      if (!cursor) return;
      if (selected.has((cursor.value as { imageId: string }).imageId)) cursor.delete();
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not delete image assets."));
    tx.onabort = () => reject(tx.error ?? new Error("Image deletion was aborted."));
  });
}


/** Move images between datasets without changing image IDs or annotation references. */
export async function moveImagesToDataset(imageIds: string[], targetDatasetId: string): Promise<void> {
  if (!imageIds.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "datasets"], "readwrite");
    const images = tx.objectStore("images"), datasets = tx.objectStore("datasets");
    const targetRequest = datasets.get(targetDatasetId);
    targetRequest.onsuccess = () => {
      const target = targetRequest.result as DatasetRecord | undefined;
      if (!target) { tx.abort(); reject(new Error("The destination dataset no longer exists.")); return; }
      const allRequest = images.getAll();
      allRequest.onsuccess = () => {
        const selected = new Set(imageIds);
        const moved = (allRequest.result as ImagePreviewRecord[]).filter(image => selected.has(image.id) && image.datasetId !== targetDatasetId);
        const deltas = new Map<string, number>();
        moved.forEach(image => {
          const previousMemberships = image.datasetIds ?? [image.datasetId];
          const nextMemberships = [...new Set([...previousMemberships.filter(id => id !== image.datasetId), targetDatasetId])];
          previousMemberships.forEach(id => {
            if (!nextMemberships.includes(id)) deltas.set(id, (deltas.get(id) ?? 0) - 1);
          });
          if (!previousMemberships.includes(targetDatasetId)) deltas.set(targetDatasetId, (deltas.get(targetDatasetId) ?? 0) + 1);
          const splitByDataset = { ...(image.splitByDataset ?? {}) };
          delete splitByDataset[image.datasetId];
          if (splitByDataset[targetDatasetId] === undefined) splitByDataset[targetDatasetId] = "unassigned";
          images.put({ ...image, datasetId: targetDatasetId, datasetIds: nextMemberships, splitByDataset });
        });
        deltas.forEach((delta, datasetId) => {
          const request = datasets.get(datasetId);
          request.onsuccess = () => { const dataset = request.result as DatasetRecord | undefined; if (dataset) datasets.put({ ...dataset, imageCount: Math.max(0, dataset.imageCount + delta), updatedAt: Date.now() }); };
        });
      };
      allRequest.onerror = () => reject(allRequest.error ?? new Error("Could not load project images."));
    };
    targetRequest.onerror = () => reject(targetRequest.error ?? new Error("Could not load the destination dataset."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not move the selected images."));
    tx.onabort = () => reject(tx.error ?? new Error("Image move was aborted."));
  });
}


/** Dataset/project links are many-to-many; assets remain stored once in the global library. */
export async function getProjectDatasetLinks(): Promise<ProjectDatasetLink[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("projectDatasetLinks", "readonly").objectStore("projectDatasetLinks").getAll();
    request.onsuccess = () => resolve(request.result as ProjectDatasetLink[]);
    request.onerror = () => reject(request.error ?? new Error("Could not load project dataset links."));
  });
}

export async function linkDatasetToProject(datasetId: string, projectId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["datasets", "projectDatasetLinks"], "readwrite");
    const request = tx.objectStore("datasets").get(datasetId);
    request.onsuccess = () => {
      const dataset = request.result as DatasetRecord | undefined;
      if (!dataset) { tx.abort(); reject(new Error("The dataset could not be found.")); return; }
      const projectIds = [...new Set([...(dataset.projectIds ?? (dataset.projectId ? [dataset.projectId] : [])), projectId])];
      tx.objectStore("datasets").put({ ...dataset, projectIds, updatedAt: Date.now() });
      tx.objectStore("projectDatasetLinks").put({ id: projectId + ":" + datasetId, projectId, datasetId, createdAt: Date.now() } as ProjectDatasetLink);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the dataset."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not link the dataset to this project."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset linking was cancelled."));
  });
}

export async function addImagesToDataset(imageIds: string[], datasetId: string): Promise<void> {
  if (!imageIds.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "datasets"], "readwrite");
    const datasets = tx.objectStore("datasets");
    const datasetRequest = datasets.get(datasetId);
    datasetRequest.onsuccess = () => {
      const dataset = datasetRequest.result as DatasetRecord | undefined;
      if (!dataset) { tx.abort(); reject(new Error("The dataset could not be found.")); return; }
      const images = tx.objectStore("images");
      const request = images.getAll();
      request.onsuccess = () => {
        const selected = new Set(imageIds);
        let added = 0;
        (request.result as ImagePreviewRecord[]).forEach(image => {
          if (!selected.has(image.id)) return;
          const datasetIds = [...new Set([...(image.datasetIds ?? [image.datasetId]), datasetId])];
          if (!(image.datasetIds ?? [image.datasetId]).includes(datasetId)) added += 1;
          images.put({ ...image, datasetIds, splitByDataset: { ...(image.splitByDataset ?? {}), [datasetId]: "unassigned" } });
        });
        if (added) datasets.put({ ...dataset, imageCount: dataset.imageCount + added, updatedAt: Date.now() });
      };
      request.onerror = () => reject(request.error ?? new Error("Could not load images from the library."));
    };
    datasetRequest.onerror = () => reject(datasetRequest.error ?? new Error("Could not load the dataset."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not add images to the dataset."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset membership update was cancelled."));
  });
}

/** Atomically replace every image split in a dataset and persist the reproducible split settings. */
export async function applyDatasetSplitAssignments(
  datasetId: string,
  assignments: { imageId: string; split: Exclude<DatasetSplit, "unassigned"> }[],
  config: DatasetSplitConfig,
): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "datasets"], "readwrite");
    const imageStore = tx.objectStore("images");
    const datasetStore = tx.objectStore("datasets");
    const datasetRequest = datasetStore.get(datasetId);
    const imagesRequest = imageStore.getAll();
    let dataset: DatasetRecord | undefined;
    let allImages: ImagePreviewRecord[] | undefined;
    let failure: Error | undefined;
    const apply = () => {
      if (!dataset || !allImages) return;
      const members = allImages.filter(image => (image.datasetIds ?? [image.datasetId]).includes(datasetId));
      const assignmentMap = new Map(assignments.map(item => [item.imageId, item.split]));
      if (assignmentMap.size !== assignments.length || members.length !== assignments.length ||
          members.some(image => !assignmentMap.has(image.id))) {
        failure = new Error("The dataset contents changed. Refresh the workspace and try again.");
        tx.abort();
        return;
      }
      members.forEach(image => imageStore.put({
        ...image,
        splitByDataset: { ...(image.splitByDataset ?? {}), [datasetId]: assignmentMap.get(image.id)! },
      }));
      datasetStore.put({ ...dataset, splitConfig: config, updatedAt: Date.now() });
    };
    datasetRequest.onsuccess = () => {
      dataset = datasetRequest.result as DatasetRecord | undefined;
      if (!dataset) { failure = new Error("The dataset could not be found."); tx.abort(); return; }
      apply();
    };
    imagesRequest.onsuccess = () => {
      allImages = imagesRequest.result as ImagePreviewRecord[];
      apply();
    };
    datasetRequest.onerror = () => { failure = datasetRequest.error ?? new Error("Could not load the dataset."); tx.abort(); };
    imagesRequest.onerror = () => { failure = imagesRequest.error ?? new Error("Could not load dataset images."); tx.abort(); };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("Could not apply dataset splits."));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Dataset split assignment was cancelled."));
  });
}

export async function updateDatasetImageSplit(datasetId: string, imageId: string, split: DatasetSplit): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("images", "readwrite");
    const store = tx.objectStore("images");
    const request = store.get(imageId);
    request.onsuccess = () => {
      const image = request.result as ImagePreviewRecord | undefined;
      if (!image || !(image.datasetIds ?? [image.datasetId]).includes(datasetId)) {
        tx.abort(); reject(new Error("The image is not part of this dataset.")); return;
      }
      store.put({ ...image, splitByDataset: { ...(image.splitByDataset ?? {}), [datasetId]: split } });
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the image."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not update the dataset split."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset split update was cancelled."));
  });
}

/** Remove selected assets from one dataset while keeping their global originals and other memberships. */
export async function removeImagesFromDataset(imageIds: string[], datasetId: string): Promise<void> {
  if (!imageIds.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "datasets"], "readwrite");
    const images = tx.objectStore("images");
    const datasets = tx.objectStore("datasets");
    const datasetRequest = datasets.get(datasetId);
    datasetRequest.onsuccess = () => {
      const dataset = datasetRequest.result as DatasetRecord | undefined;
      if (!dataset) { tx.abort(); reject(new Error("The dataset could not be found.")); return; }
      const imageRequest = images.getAll();
      imageRequest.onsuccess = () => {
        const selected = new Set(imageIds);
        let removed = 0;
        (imageRequest.result as ImagePreviewRecord[]).forEach(image => {
          if (!selected.has(image.id)) return;
          const memberships = image.datasetIds ?? [image.datasetId];
          if (!memberships.includes(datasetId)) return;
          const nextMemberships = memberships.filter(id => id !== datasetId);
          const nextSplits = { ...(image.splitByDataset ?? {}) };
          delete nextSplits[datasetId];
          images.put({
            ...image,
            datasetId: nextMemberships[0] ?? "",
            datasetIds: nextMemberships,
            splitByDataset: nextSplits,
          });
          removed += 1;
        });
        if (removed) datasets.put({ ...dataset, imageCount: Math.max(0, dataset.imageCount - removed), updatedAt: Date.now() });
      };
      imageRequest.onerror = () => reject(imageRequest.error ?? new Error("Could not load global images."));
    };
    datasetRequest.onerror = () => reject(datasetRequest.error ?? new Error("Could not load the dataset."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not remove images from the dataset."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset membership removal was cancelled."));
  });
}

/** Unlink a dataset from one project without deleting either the dataset or its images. */
export async function unlinkDatasetFromProject(datasetId: string, projectId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["datasets", "projectDatasetLinks"], "readwrite");
    const datasets = tx.objectStore("datasets");
    const request = datasets.get(datasetId);
    request.onsuccess = () => {
      const dataset = request.result as DatasetRecord | undefined;
      if (!dataset) { tx.abort(); reject(new Error("The dataset could not be found.")); return; }
      datasets.put({
        ...dataset,
        projectIds: (dataset.projectIds ?? (dataset.projectId ? [dataset.projectId] : [])).filter(id => id !== projectId),
        updatedAt: Date.now(),
      });
      tx.objectStore("projectDatasetLinks").delete(projectId + ":" + datasetId);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not load the dataset."));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not unlink the dataset from this project."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset unlink was cancelled."));
  });
}

export async function getImagesForProject(projectId: string): Promise<ImagePreviewRecord[]> {
  const [images, links] = await Promise.all([getImages(), getProjectDatasetLinks()]);
  const datasetIds = links.filter(link => link.projectId === projectId).map(link => link.datasetId);
  const allowed = new Set(datasetIds);
  return images.flatMap(image => {
    const memberships = image.datasetIds ?? [image.datasetId];
    const matching = memberships.filter(id => allowed.has(id));
    if (!matching.length) return [];
    return [{ ...image, projectId, datasetId: matching[0] }];
  });
}

/** Read annotation coverage for a dataset, keeping every project's labels isolated. */
export type DatasetProjectAnnotationAnalytics = {
  projectId: string;
  annotatedImages: number;
  annotationObjects: number;
  classCounts: Array<{ value: number; name: string; count: number }>;
};
export async function getDatasetProjectAnnotationAnalytics(
  imageIds: string[],
  projectIds: string[],
): Promise<DatasetProjectAnnotationAnalytics[]> {
  if (!imageIds.length || !projectIds.length) {
    return projectIds.map(projectId => ({ projectId, annotatedImages: 0, annotationObjects: 0, classCounts: [] }));
  }
  const db = await openDatabase();
  const [annotations, projects] = await Promise.all([
    new Promise<StoredAnnotationRecord[]>((resolve, reject) => {
      const request = db.transaction("projectAnnotations", "readonly").objectStore("projectAnnotations").getAll();
      request.onsuccess = () => resolve(request.result as StoredAnnotationRecord[]);
      request.onerror = () => reject(request.error ?? new Error("Could not read project annotations."));
    }),
    Promise.all(projectIds.map(async projectId => {
      const request = db.transaction("projects", "readonly").objectStore("projects").get(projectId);
      return new Promise<ProjectRecord | undefined>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result as ProjectRecord | undefined);
        request.onerror = () => reject(request.error ?? new Error("Could not read project class metadata."));
      });
    })),
  ]);
  const allowedImages = new Set(imageIds);
  return projectIds.map((projectId, index) => {
    const classNames = new Map((projects[index]?.classes ?? []).map(item => [item.value, item.name]));
    const classCounts = new Map<number, { name: string; count: number }>();
    let annotatedImages = 0;
    let annotationObjects = 0;
    annotations.forEach(annotation => {
      if (annotation.projectId !== projectId || !allowedImages.has(annotation.imageId)) return;
      const vectors = annotation.vectorObjects ?? [];
      const polygons = annotation.polygons ?? [];
      const objectCount = vectors.length + polygons.length;
      const hasRaster = [annotation.mask, annotation.instanceMask].some(value =>
        value instanceof Blob ? value.size > 0 : value instanceof ArrayBuffer ? value.byteLength > 0 : false,
      );
      if (!objectCount && !hasRaster) return;
      annotatedImages += 1;
      annotationObjects += objectCount;
      vectors.forEach(item => {
        const current = classCounts.get(item.classValue) ?? { name: classNames.get(item.classValue) ?? "Class " + item.classValue, count: 0 };
        current.count += 1;
        classCounts.set(item.classValue, current);
      });
      polygons.forEach(item => {
        const current = classCounts.get(item.classValue) ?? { name: classNames.get(item.classValue) ?? "Class " + item.classValue, count: 0 };
        current.count += 1;
        classCounts.set(item.classValue, current);
      });
    });
    return {
      projectId,
      annotatedImages,
      annotationObjects,
      classCounts: [...classCounts.entries()].map(([value, item]) => ({ value, ...item })).sort((a, b) => b.count - a.count),
    };
  });
}

export async function getDatasetsForProject(projectId: string): Promise<DatasetRecord[]> {
  const [datasets, links] = await Promise.all([getDatasets(), getProjectDatasetLinks()]);
  const ids = new Set(links.filter(link => link.projectId === projectId).map(link => link.datasetId));
  return datasets.filter(dataset => ids.has(dataset.id));
}


/** Load project-scoped annotation records and class palettes for dataset readiness validation. */
export type DatasetProjectAnnotationSource = {
  projectId: string;
  taskType?: ProjectRecord["taskType"];
  classes: AnnotationClass[];
  annotations: StoredAnnotationRecord[];
};
export async function getDatasetProjectAnnotationSources(
  imageIds: string[],
  projectIds: string[],
): Promise<DatasetProjectAnnotationSource[]> {
  if (!projectIds.length) return [];
  const db = await openDatabase();
  const [annotations, projects] = await Promise.all([
    new Promise<StoredAnnotationRecord[]>((resolve, reject) => {
      const request = db.transaction("projectAnnotations", "readonly").objectStore("projectAnnotations").getAll();
      request.onsuccess = () => resolve(request.result as StoredAnnotationRecord[]);
      request.onerror = () => reject(request.error ?? new Error("Could not read project annotations."));
    }),
    Promise.all(projectIds.map(projectId => new Promise<ProjectRecord | undefined>((resolve, reject) => {
      const request = db.transaction("projects", "readonly").objectStore("projects").get(projectId);
      request.onsuccess = () => resolve(request.result as ProjectRecord | undefined);
      request.onerror = () => reject(request.error ?? new Error("Could not read project class metadata."));
    }))),
  ]);
  const allowedImages = new Set(imageIds);
  return projectIds.map((projectId, index) => ({
    projectId,
    taskType: projects[index]?.taskType,
    classes: projects[index]?.classes ?? [],
    annotations: annotations.filter(annotation => annotation.projectId === projectId && allowedImages.has(annotation.imageId)),
  }));
}

/** Persist a complete, immutable dataset snapshot bundle for later recovery/download. */
export async function saveDatasetExport(record: DatasetExportRecord): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("datasetExports", "readwrite");
    tx.objectStore("datasetExports").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save the dataset export history."));
    tx.onabort = () => reject(tx.error ?? new Error("Dataset export history save was cancelled."));
  });
}
export async function getDatasetExports(datasetId: string): Promise<DatasetExportRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("datasetExports", "readonly").objectStore("datasetExports").index("datasetId").getAll(datasetId);
    request.onsuccess = () => resolve((request.result as DatasetExportRecord[]).sort((a, b) => b.createdAt - a.createdAt));
    request.onerror = () => reject(request.error ?? new Error("Could not load dataset export history."));
  });
}


/** Persist one model suggestion without modifying the human annotation record. */
export async function savePredictionCandidate(candidate: PredictionCandidate): Promise<void> {
  if (!validatePredictionCandidate(candidate)) throw new Error("The model prediction candidate is invalid.");
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("modelPredictions", "readwrite");
    tx.objectStore("modelPredictions").put(candidate);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save the model prediction."));
    tx.onabort = () => reject(tx.error ?? new Error("Model prediction save was aborted."));
  });
}

/** Load suggestions for one project/image pair, newest first. */
export async function getPredictionCandidates(imageId: string, projectId: string): Promise<PredictionCandidate[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("modelPredictions", "readonly").objectStore("modelPredictions").getAll();
    request.onsuccess = () => resolve((request.result as PredictionCandidate[])
      .filter(candidate => candidate.imageId === imageId && candidate.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt));
    request.onerror = () => reject(request.error ?? new Error("Could not load model predictions."));
  });
}

/** Load prediction candidates for a project and a bounded set of image IDs. */
export async function getProjectPredictionCandidates(projectId: string, imageIds: string[]): Promise<PredictionCandidate[]> {
  if (!imageIds.length) return [];
  const allowedImages = new Set(imageIds);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("modelPredictions", "readonly").objectStore("modelPredictions").getAll();
    request.onsuccess = () => resolve((request.result as PredictionCandidate[])
      .filter(candidate => candidate.projectId === projectId && allowedImages.has(candidate.imageId))
      .sort((a, b) => b.createdAt - a.createdAt));
    request.onerror = () => reject(request.error ?? new Error("Could not load project prediction candidates."));
  });
}

/** Record a human review decision while retaining the original model output. */
export async function updatePredictionCandidateReview(
  candidateId: string,
  projectId: string,
  status: PredictionReviewStatus,
  acceptedAnnotationIds: string[] = [],
): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("modelPredictions", "readwrite");
    const store = tx.objectStore("modelPredictions");
    const request = store.get(candidateId);
    let failure: Error | undefined;
    request.onsuccess = () => {
      const candidate = request.result as PredictionCandidate | undefined;
      if (!candidate || candidate.projectId !== projectId) {
        failure = new Error("The model prediction could not be found in this project.");
        tx.abort();
        return;
      }
      const reviewed = status === "pending" ? undefined : Date.now();
      const updated: PredictionCandidate = {
        ...candidate,
        status,
        reviewedAt: reviewed,
        acceptedAnnotationIds: status === "accepted" || status === "corrected"
          ? [...new Set(acceptedAnnotationIds)]
          : undefined,
      };
      if (!validatePredictionCandidate(updated)) {
        failure = new Error("The model prediction review update is invalid.");
        tx.abort();
        return;
      }
      store.put(updated);
    };
    request.onerror = () => { failure = request.error ?? new Error("Could not load the model prediction."); tx.abort(); };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("Could not update the model prediction review."));
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Model prediction review update was aborted."));
  });
}

/** Remove a candidate explicitly; rejecting a suggestion should normally retain its audit record. */
export async function deletePredictionCandidate(candidateId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("modelPredictions", "readwrite");
    tx.objectStore("modelPredictions").delete(candidateId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not delete the model prediction."));
    tx.onabort = () => reject(tx.error ?? new Error("Model prediction deletion was aborted."));
  });
}
