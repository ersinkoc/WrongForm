# ADR 0574 — Özel belge paketlerini kuyruğa al

Durum: Kabul edildi

## Bağlam

Yanıtlar ekranından tek PDF veya ayrı PDF’ler içeren ZIP indirilebilmeli. Bin yanıtlık üretim, tek yanıtla aynı şablon çözümünü ve güncel çalışma alanı yetkilerini kullanmalı.

## Karar

İstek tek formda yanıt kimliklerini ve revizyonlarını, seçilen şablonun sürümünü ve isteyeni sabitler. Olay yalnız paket kimliğini taşır. İşçi 100 üyelik sayfalarda mevcut belge üretimini çağırır. Arşivleyen adım doğrulanmış kaynakları sırayla akışla okur ve çıktıyı özel depoya yazar. Aktarım tamamlanınca form ve yanıtlar kısa bir işlemde doğrulanıp dosya kaydı yayımlanır. PDF akışı mevcut birleştiriciyi, ZIP akışı mevcut ZIP sağlayıcısının dosya modunu kullanır.

## Sonuçlar

Yeniden deneme hazır kaynakları kullanır. Kaynaklardan biri tamamlanamazsa kısmi çıktı indirilmez. Üretilen kaynak PDF’ler yanıtın belge geçmişinde yer alır. Paket durumu ve indirme isteyene ve güncel izinlerine bağlıdır. Arındırılan, silinen veya iptal edilen kaynak, paket indirmesini kapatır. Paket özel arşivde tutulur.
