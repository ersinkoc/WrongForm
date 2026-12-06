# ADR 0569 — Kayıtlı belgenin şablon sürümüyle yeniden üretim

Durum: Kabul edildi

## Bağlam

Bir yanıt düzeltildiğinde operatör seçili belgenin yerleşimiyle yeni çıktı alabilmeli.

## Karar

Belge satırındaki yeniden üretme eylemi seçili belgenin şablon kimliğini ve sürümünü kullanır. Sunucu aynı kuruluş ve çalışma alanındaki güncel yanıt revizyonunu dondurur. Mevcut belge işine yeni kimlik ayrılır ve tekrar anahtarı aynı isteği tekilleştirir. Kuyruk ve işçi mevcut izin denetimlerini uygular.

## Sonuçlar

Yeni çıktı ayrı bir dosya ve arşiv kaydı alır. Önceki belgenin geçmişi ve erişim durumu korunur.
