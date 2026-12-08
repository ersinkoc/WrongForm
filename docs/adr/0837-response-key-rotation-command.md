# ADR 0837 — Veri anahtarı rotasyonunu kurulum komutuyla başlat

Durum: Kabul edildi

## Bağlam

Saatlik işçi eski yanıt zarflarını etkin veri anahtarıyla yeniden şifreler. Kurulum yöneticisi, rotasyonun kuruluşunu ve beklenen sürümünü açıkça belirler.

## Karar

Komut çalışan kurulumun yapılandırmasındaki uygulama rolünü ve ana anahtarını kullanır. Kuruluşa özgü rotasyon kilidi altında beklenen etkin sürümü ve anahtarın açılabildiğini doğrular. Yeni sürümü etkinleştirir ve aynı işlemde denetim kaydı yazar. Çıktısı yalnız kuruluş kimliği ile yeni sürümdür.

## Sonuçlar

Tekrarlanan aynı komut sürümü yeniden artırmaz. Önceki sürümler yanıt, makbuz ve bağlı zarflar için okunabilir kalır. İlk anahtar normal hassas veri yazımı sırasında oluşturulur.
