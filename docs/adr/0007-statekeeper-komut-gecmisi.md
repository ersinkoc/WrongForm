# 0007 — Komut geçmişi

Durum: Kabul edildi

## Bağlam

@oxog/statekeeper 1.0.0 `CommandStrategy`, kayıtlı komut için özel inverse işlevini güncel duruma uygulayabiliyor. Testte eşzamanlı eklenen öğe korunarak undo ve redo çalıştı.

## Karar

Builder geçmişi, komut kaydı ve komut girdileri için StateKeeper stratejisini kullanır. Op ve inverse üretimi builder-core sorumluluğudur.

## Sonuçlar

Komut payload'ı çalışma zamanında ilgili op türüne daraltılır.
