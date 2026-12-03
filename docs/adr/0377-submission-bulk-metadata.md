# ADR 0377 — Toplu yanıt durumları, etiketleri ve atamaları

Durum: Kabul edildi

## Bağlam

Yanıtlar tek çalışma alanında seçilir ve metadata değişiklikleri geçmişte görülür. Toplu işlemin bir bölümünün başarısız olması diğer yanıtları etkilememelidir.

## Karar

İstek form kimliği ve tam bir seçim taşır. Seçim en çok 200 belirli yanıt kimliği ya da yayın kapsamındaki bir filtredir. Çalışma alanında `submissions:edit` aranır. `setStatus` geçerli yayının durumunu, `assign` çalışma alanında yanıt okuyabilen etkin üyeyi seçer. `addTags` ve `removeTags` etiket kümesini günceller ve geçmişe eklenen ve kaldırılan etiketleri yazar.

Eşleşen satırlar kimlik sırasıyla kilitlenir. Bir kimlik kapsam dışındaysa istek uygulanmaz. Yalnız gerçekten değişen yanıt güncellenir, zaman çizelgesi ve outbox olayı aynı işlemde yazılır.

## Sonuçlar

Aynı metadata güncellemesinin tekrarı ek olay üretmez. Atamayı kaldırma ve etiket değişimleri geçmişten görülebilir.
