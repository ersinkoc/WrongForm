# ADR 0749 — Görev süresini ve zaman aşımını sakla

Durum: Kabul edildi

## Bağlam

Görev süresi işçi yeniden başlatılsa da tutarlı olmalı. Tatil takvimi kuruluşun veri setinden gelebilir.

## Karar

Görevin son zamanı token giriş anı, SLA süresi ve isteğe bağlı çalışma takvimiyle hesaplanır. Tatiller aynı kuruluşun etkin veri seti sürümündeki tarih sütunundan okunur. Açık görevler için zamanlayıcı, görev kaydıyla aynı işlemde planlanır. Son zamanında açık kalan görev süresi dolmuş sayılır, denetim olayı yazılır ve eklenti gerekirse `timeout` sonucu üretir.

## Sonuçlar

Tamamlanmış kararın girdisi zamanlayıcıdan önce kaydedildiyse o karar işlenir. Yeniden teslim aynı görevi tekrar sona erdirmez.
