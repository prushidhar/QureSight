import { apiClient } from "@/lib/api";

export interface DatasetItem {
  id: number;
  userId?: number | null;
  patientId?: string | null;
  name: string;
  description?: string | null;
  fileName: string;
  fileType: string;
  createdAt: string;
}

export interface DatasetListResponse {
  datasets: DatasetItem[];
}

export class DatasetService {
  static async listDatasets(limit = 50, offset = 0): Promise<DatasetItem[]> {
    const res = await apiClient.get<DatasetListResponse>("/datasets", {
      params: { limit, offset },
    });
    return res.data?.datasets || [];
  }

  static async uploadCsv(payload: {
    name: string;
    description?: string;
    patientId?: string;
    file: File;
  }): Promise<DatasetItem> {
    const form = new FormData();
    form.append("name", payload.name.trim());
    if (payload.description?.trim()) {
      form.append("description", payload.description.trim());
    }
    if (payload.patientId?.trim()) {
      form.append("patient_id", payload.patientId.trim());
    }
    form.append("file", payload.file);

    const res = await apiClient.post<DatasetItem>("/datasets/upload", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data;
  }

  static async deleteDataset(datasetId: number): Promise<void> {
    await apiClient.delete(`/datasets/${datasetId}`);
  }
}
